revoke all on function public.delete_expired_scan_history()
  from public, anon, authenticated;
grant execute on function public.delete_expired_scan_history()
  to service_role;

notify pgrst, 'reload schema';
