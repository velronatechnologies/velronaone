# Shop WhatsApp setup

Velrona One stores one WhatsApp Business connection per company workspace. A shop owner starts Meta Embedded Signup from **WhatsApp setup**. The API exchanges Meta's one-time code, verifies the selected phone number belongs to the returned WhatsApp Business Account, encrypts the resulting access token, and stores the connection against the signed-in organization. Invoice, reminder, and receipt messages use that organization's phone number.

## Deployment configuration

Configure these on the **API service** in Render:

| Variable | Value |
| --- | --- |
| `META_APP_ID` | App ID from the Meta app used for Embedded Signup |
| `META_APP_SECRET` | App Secret for the same Meta app; keep server-side only |
| `WHATSAPP_ENCRYPTION_KEY` | A 32-byte key encoded as 64 hexadecimal characters |
| `WHATSAPP_TEMPLATE_INVOICE` | Approved invoice template name |
| `WHATSAPP_TEMPLATE_REMINDER` | Approved payment reminder template name |
| `WHATSAPP_TEMPLATE_RECEIPT` | Approved payment receipt template name |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated Velrona operator email addresses allowed to suspend and restore company workspaces |

Generate an encryption key locally with `openssl rand -hex 32`, then save it directly in Render's secret environment settings. Do not put it in source control, a browser variable, or chat. Keep it stable: changing it makes existing saved tokens unreadable.

Configure these on the **web service/build** in Vercel:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_META_APP_ID` | Same Meta app ID as the API |
| `NEXT_PUBLIC_META_CONFIG_ID` | The Embedded Signup configuration ID created in Meta |

Redeploy the web app after changing `NEXT_PUBLIC_*` values because Next.js embeds them at build time. The Meta app must be configured for WhatsApp Embedded Signup, the production app/domain must be allowed by Meta, and the chosen business must be eligible to connect. Meta's current review, permission, and business verification requirements apply.

## Before enabling customer sends

Create and get approval for the invoice, reminder, and receipt message templates in WhatsApp Manager. Configure those exact template names on the API. The shop still needs customer consent recorded with a valid WhatsApp number before a message can be sent. Meta controls the actual sender display name and approval; the name shown in the ERP is not a substitute for Meta approval.

The current app-level `WHATSAPP_TEMPLATE_*` values are shared configuration, so the template names and language must exist and be approved for each connected shop's WhatsApp Business Account. Per-shop template selection can be added if shops need different template names or languages.

## Suspension and disconnect

The **Platform admin → Company access control** screen is available only to emails listed in `PLATFORM_ADMIN_EMAILS`. Suspending a workspace immediately blocks authenticated ERP API calls, including WhatsApp sends. Restoring access requires an operator to choose a new license expiry date. This is a manual operator action; there is no payment-provider renewal webhook in this release.

When a shop disconnects WhatsApp or an operator suspends it, the API first disables the connection inside Velrona, then asks Meta to revoke the `whatsapp_business_management` and `whatsapp_business_messaging` permissions. The API keeps the encrypted token only when Meta does not confirm revocation, marks the connection disabled, and provides a retry control. Meta's Graph API documents permission revocation at <https://developers.facebook.com/docs/graph-api/reference/user/permissions/>. If Meta rejects the revoke call for a token/account configuration, the shop owner can remove Velrona from Meta Business Integrations; the local suspension still blocks sending.
