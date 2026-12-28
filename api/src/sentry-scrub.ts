/** Remove request, identity, and message content before an event reaches Sentry. */
export function scrubSentryEvent<T>(event: T): T {
  const mutable = event as Record<string, any>;
  mutable.user = undefined;
  mutable.request = undefined;
  mutable.breadcrumbs = [];
  mutable.extra = undefined;
  mutable.contexts = {};
  mutable.tags = {};
  mutable.transaction = "API exception";
  mutable.message = "Unhandled API error";
  if (mutable.logentry) mutable.logentry = { message: "Unhandled API error", params: [] };
  for (const exception of mutable.exception?.values || []) exception.value = "Unhandled API error";
  return event;
}
