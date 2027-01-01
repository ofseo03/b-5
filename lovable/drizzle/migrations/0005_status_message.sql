ALTER TABLE public.personas
  ADD CONSTRAINT personas_intro_length CHECK (
    intro IS NULL OR (char_length(btrim(intro)) BETWEEN 1 AND 60 AND intro !~ '[\r\n]')
  ),
  ADD CONSTRAINT personas_intro_no_assertive_label CHECK (
    intro IS NULL OR intro !~ '당신은\s?\S*\s?(형|타입|유형)(입니다|이에요|예요)'
  );

ALTER TABLE public.moderation_flags DROP CONSTRAINT moderation_flags_source_check;
ALTER TABLE public.moderation_flags ADD CONSTRAINT moderation_flags_source_check
  CHECK (source IN ('message', 'opener', 'intro'));