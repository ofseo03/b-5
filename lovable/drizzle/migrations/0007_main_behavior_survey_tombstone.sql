ALTER TABLE public.chat_rooms ADD COLUMN study_group text CHECK (study_group IN ('A','B'));
UPDATE public.chat_rooms SET study_group=CASE WHEN persona_turns>0 THEN 'B' WHEN real_requested_at IS NOT NULL THEN 'A' END;
CREATE FUNCTION public.set_study_group() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
IF OLD.study_group IS NOT NULL AND NEW.study_group IS DISTINCT FROM OLD.study_group THEN RAISE EXCEPTION 'study group is fixed once decided' USING ERRCODE='check_violation'; END IF;
IF NEW.study_group IS NULL THEN IF NEW.persona_turns>0 THEN NEW.study_group:='B'; ELSIF NEW.real_requested_at IS NOT NULL THEN NEW.study_group:='A'; END IF; END IF; RETURN NEW; END $$;
CREATE TRIGGER chat_rooms_study_group BEFORE UPDATE ON public.chat_rooms FOR EACH ROW EXECUTE FUNCTION public.set_study_group();
COMMENT ON COLUMN public.users."group" IS 'DEPRECATED: legacy signup assignment; replaced by chat_rooms.study_group';
COMMENT ON COLUMN public.survey_responses."group" IS 'DEPRECATED: legacy copied assignment; effective group is joined from chat_rooms.study_group. New rows use compatibility default A.';
ALTER TABLE public.survey_responses ALTER COLUMN "group" SET DEFAULT 'A';
CREATE OR REPLACE VIEW public.match_message_counts AS SELECT r.id AS match_id,r.initiator_id,r.partner_id,r.study_group AS "group",r.mode,r.created_at,r.real_started_at,r.closed_at,r.persona_turns,count(m.id) FILTER (WHERE m.phase='real' AND m.sender_type='user') AS real_message_count,count(m.id) FILTER (WHERE m.phase='persona' AND m.sender_type='user') AS persona_message_count,u.is_mock AS initiator_is_mock FROM public.chat_rooms r JOIN public.users u ON u.id=r.initiator_id LEFT JOIN public.messages m ON m.room_id=r.id GROUP BY r.id,u.is_mock;
CREATE OR REPLACE FUNCTION public.enforce_survey_rules() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ DECLARE r public.chat_rooms%ROWTYPE; mock boolean; real_count integer; my_count integer; BEGIN
SELECT * INTO r FROM public.chat_rooms WHERE id=NEW.match_id;
IF NEW.user_id<>r.initiator_id THEN RAISE EXCEPTION 'survey: only the match initiator answers' USING ERRCODE='check_violation'; END IF;
SELECT is_mock INTO mock FROM public.users WHERE id=NEW.user_id;
IF mock THEN RAISE EXCEPTION 'survey: mock profiles are not surveyed' USING ERRCODE='check_violation'; END IF;
IF public.survey_match_index(NEW.match_id)>=3 THEN RAISE EXCEPTION 'survey: only the first 3 matches are surveyed' USING ERRCODE='check_violation'; END IF;
IF NEW.phase='pre' AND (r.mode<>'persona' OR r.real_requested_at IS NOT NULL) THEN RAISE EXCEPTION 'survey: pre survey must come before the real chat request' USING ERRCODE='check_violation'; END IF;
IF NEW.phase='post' THEN SELECT count(*) INTO my_count FROM public.messages WHERE room_id=NEW.match_id AND phase='real' AND sender_type='user' AND sender_user_id=NEW.user_id; IF r.mode<>'real' OR my_count<3 THEN RAISE EXCEPTION 'survey: post survey needs 3 real messages from the respondent' USING ERRCODE='check_violation'; END IF; END IF;
IF NEW.phase='followup' THEN SELECT real_message_count INTO real_count FROM public.match_message_counts WHERE match_id=NEW.match_id; IF r.study_group IS DISTINCT FROM 'B' THEN RAISE EXCEPTION 'survey: follow-up is only for matches that talked with the toki' USING ERRCODE='check_violation'; END IF; IF r.mode<>'real' OR real_count<10 THEN RAISE EXCEPTION 'survey: follow-up needs 10 real messages' USING ERRCODE='check_violation'; END IF; END IF;
RETURN NEW; END $$;
CREATE FUNCTION public.delete_account(p_user_id uuid) RETURNS SETOF public.chat_rooms LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
UPDATE public.users SET deleted_at=now(),password_hash=NULL,session_version=session_version+1 WHERE id=p_user_id AND NOT is_mock AND deleted_at IS NULL;
IF NOT FOUND THEN RETURN; END IF;
DELETE FROM public.onboarding_drafts WHERE user_id=p_user_id;
DELETE FROM public.personas WHERE user_id=p_user_id;
DELETE FROM public.persona_answers WHERE user_id=p_user_id;
DELETE FROM public.swipes WHERE swiper_id=p_user_id OR target_id=p_user_id;
DELETE FROM public.daily_swipes WHERE user_id=p_user_id;
DELETE FROM public.blocks WHERE blocker_id=p_user_id;
RETURN QUERY UPDATE public.chat_rooms SET closed_at=now(),closed_by=p_user_id WHERE closed_at IS NULL AND p_user_id IN (initiator_id,partner_id) RETURNING *;
END $$;
REVOKE ALL ON FUNCTION public.delete_account(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account(uuid) TO service_role;