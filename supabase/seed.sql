-- Non-sensitive reference data for local/staging environments.
-- No users, passwords, credentials, or real threat intelligence are seeded.

insert into public.data_retention_policies (policy_key, retention_days)
values
  ('scan_history', 365),
  ('notification_metadata', 30),
  ('incident_evidence', 365)
on conflict (policy_key) do nothing;

insert into public.admin_roles (role_key, description)
values
  ('super_admin', 'Full administrative authority, subject to MFA'),
  ('admin', 'Administrative operations'),
  ('moderator', 'Threat-intelligence and content moderation'),
  ('support_admin', 'Limited support operations')
on conflict (role_key) do nothing;

insert into public.detection_rule_versions (version, description, status)
values ('mvp-rules-v1', 'Synthetic local MVP rule baseline', 'ACTIVE')
on conflict (version) do nothing;

insert into public.notification_templates (template_key, severity, title, body_template)
values
  ('security_alert', 'HIGH', 'Security alert', 'Review the security alert in Cyvora.'),
  ('family_alert', 'MEDIUM', 'Family security update', 'A family security update is available.')
on conflict (template_key) do nothing;
