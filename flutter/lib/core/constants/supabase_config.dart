import 'package:flutter/foundation.dart';

const supabaseUrl = String.fromEnvironment(
  'SUPABASE_URL',
  defaultValue: 'https://srpbpmbnfqkpaqijycqw.supabase.co',
);
const supabasePublishableKey = String.fromEnvironment(
  'SUPABASE_PUBLISHABLE_KEY',
  defaultValue: 'sb_publishable_StkZSaouKW8Lrc9fhu-wjQ_XNw8qFUc',
);

String get authRedirectUrl {
  if (kIsWeb) {
    final origin = Uri.base.origin;
    return origin.isEmpty ? 'http://localhost:3000' : origin;
  }

  return 'io.supabase.cyvora://login-callback/';
}
