export type OutboundEmail = { to: string; subject: string; text: string };

/** Uses the Resend-compatible email API. No message body or token is logged. */
export async function sendEmail(message: OutboundEmail): Promise<boolean> {
  const apiKey = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return false;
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
    return response.ok;
  } catch {
    return false;
  }
}
