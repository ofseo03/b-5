ALTER TABLE public.chat_rooms DROP CONSTRAINT chat_rooms_persona_turns_check;
ALTER TABLE public.chat_rooms ADD CONSTRAINT chat_rooms_persona_turns_check CHECK (persona_turns BETWEEN 0 AND 8);
CREATE OR REPLACE FUNCTION public.enforce_message_rules() RETURNS trigger LANGUAGE plpgsql SET search_path TO public AS $$
DECLARE r public.chat_rooms%ROWTYPE;
BEGIN
SELECT * INTO r FROM public.chat_rooms WHERE id = NEW.room_id FOR UPDATE;
IF r.closed_at IS NOT NULL THEN RAISE EXCEPTION 'room is closed' USING ERRCODE = 'check_violation'; END IF;
IF NEW.phase = 'persona' THEN
IF r.mode <> 'persona' THEN RAISE EXCEPTION 'persona phase is over for this room' USING ERRCODE = 'check_violation'; END IF;
IF NEW.sender_type = 'user' THEN
IF NEW.sender_user_id <> r.initiator_id THEN RAISE EXCEPTION 'only the initiator talks to the persona' USING ERRCODE = 'check_violation'; END IF;
IF r.persona_turns >= 8 THEN RAISE EXCEPTION 'persona chat is limited to 8 turns' USING ERRCODE = 'check_violation'; END IF;
UPDATE public.chat_rooms SET persona_turns = persona_turns + 1 WHERE id = r.id;
END IF;
ELSE
IF r.mode <> 'real' THEN RAISE EXCEPTION 'real chat has not started' USING ERRCODE = 'check_violation'; END IF;
IF NEW.sender_type = 'persona' THEN RAISE EXCEPTION 'personas do not speak in real chat' USING ERRCODE = 'check_violation'; END IF;
IF NEW.sender_type = 'user' AND NEW.sender_user_id NOT IN (r.initiator_id,r.partner_id) THEN RAISE EXCEPTION 'only the two members can talk (1:1 only)' USING ERRCODE = 'check_violation'; END IF;
END IF;
IF NEW.audience_id IS NOT NULL AND NEW.audience_id NOT IN (r.initiator_id,r.partner_id) THEN RAISE EXCEPTION 'audience must be a room member' USING ERRCODE = 'check_violation'; END IF;
RETURN NEW;
END $$;