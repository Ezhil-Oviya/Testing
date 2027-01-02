-- Align user_preferences.wake_word_mode check constraint with frontend WakeWordEngineMode type
alter table public.user_preferences
  drop constraint if exists user_preferences_wake_word_mode_check;

alter table public.user_preferences
  add constraint user_preferences_wake_word_mode_check
  check (wake_word_mode in ('hybrid', 'acoustic-offline', 'speech-only'));
