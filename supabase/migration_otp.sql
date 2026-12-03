-- Allow password-reset OTP codes alongside invite and reset tokens.
-- Run in the Supabase SQL editor after schema.sql if tokens already exist.

alter table tokens drop constraint if exists tokens_purpose_check;
alter table tokens
  add constraint tokens_purpose_check
  check (purpose in ('reset', 'reset_otp', 'invite'));
