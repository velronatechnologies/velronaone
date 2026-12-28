export type OutboundEmail = { to: string; subject: string; text: string; purpose: "verification" | "password_reset" };

/** Uses the Resend-compatible email API. No message body or token is logged. */
export async function sendEmail(message: OutboundEmail): Promise<boolean> {
  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    console.warn(JSON.stringify({ event: "email_delivery_failed", purpose: message.purpose, reason: "provider_configuration_missing" }));
    return false;
  }
  const endpoint = process.env.EMAIL_PROVIDER_URL?.trim() || "https://api.resend.com/emails";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) console.warn(JSON.stringify({ event: "email_delivery_failed", purpose: message.purpose, reason: "provider_rejected", statusCode: response.status }));
    return response.ok;
  } catch (error) {
    console.warn(JSON.stringify({ event: "email_delivery_failed", purpose: message.purpose, reason: error instanceof Error && error.name === "TimeoutError" ? "provider_timeout" : "provider_network_error" }));
    return false;
  }
}
