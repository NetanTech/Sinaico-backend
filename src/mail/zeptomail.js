/**
 * ZeptoMail (Zoho) transactional email sender.
 * Docs: POST https://api.zeptomail.com/v1.1/email
 * Auth header: Authorization: Zoho-enczapikey <token>
 */

export function createMailer(config) {
  const enabled = Boolean(config.zeptomailToken && config.mailFrom);
  const endpoint = config.zeptomailEndpoint || "https://api.zeptomail.com/v1.1/email";

  async function send({ to, toName, subject, html, text }) {
    if (!enabled) {
      console.warn(`[mail] skipped (ZeptoMail not configured): ${subject} → ${to}`);
      return { skipped: true };
    }
    const body = {
      from: {
        address: config.mailFrom,
        name: config.mailFromName || "Sinai Collaterals",
      },
      to: [
        {
          email_address: {
            address: to,
            name: toName || to,
          },
        },
      ],
      subject,
      htmlbody: html,
    };
    if (text) body.textbody = text;
    if (config.zeptomailBounce) body.bounce_address = config.zeptomailBounce;

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Zoho-enczapikey ${config.zeptomailToken}`,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`ZeptoMail ${response.status}: ${detail.slice(0, 400)}`);
    }
    return response.json();
  }

  async function sendSafe(payload) {
    try {
      return await send(payload);
    } catch (error) {
      console.error(`[mail] failed: ${payload.subject} → ${payload.to}`, error.message || error);
      return { failed: true, error: String(error.message || error) };
    }
  }

  return {
    enabled,
    send,
    sendSafe,
    async sendInvite({ to, name, role, token }) {
      const link = `${config.appBaseUrl}/accept-invitation?token=${encodeURIComponent(token)}`;
      return sendSafe({
        to,
        toName: name,
        subject: "You're invited to Sinai Collaterals",
        text: `Hi ${name},\n\nYou have been invited as ${role}. Open this link to set your password:\n${link}\n\nThis link expires in 7 days.`,
        html: `<p>Hi ${escapeHtml(name)},</p>
<p>You have been invited to Sinai Collaterals as <strong>${escapeHtml(role)}</strong>.</p>
<p><a href="${link}">Set your password</a></p>
<p>This link expires in 7 days.</p>`,
      });
    },
    async sendResetOtp({ to, name, code }) {
      return sendSafe({
        to,
        toName: name,
        subject: "Your Sinai password reset code",
        text: `Hi ${name || ""},\n\nYour verification code is ${code}. It expires in 15 minutes.\n\nIf you did not ask to reset your password, you can ignore this email.`,
        html: `<p>Hi ${escapeHtml(name || "")},</p>
<p>Your Sinai Collaterals verification code is:</p>
<p style="font-size:24px;font-weight:700;letter-spacing:4px">${escapeHtml(code)}</p>
<p>It expires in 15 minutes.</p>
<p>If you did not ask to reset your password, you can ignore this email.</p>`,
      });
    },
    async sendAlert({ to, toName, alert, productName }) {
      const subject = `Alert: ${alert.type} · ${productName || "Product"}`;
      return sendSafe({
        to,
        toName,
        subject,
        text: `${alert.type}\n${productName || ""}\n${alert.description || ""}\n\nOpen Sinai Collaterals: ${config.appBaseUrl}/alerts`,
        html: `<p><strong>${escapeHtml(alert.type)}</strong></p>
<p>${escapeHtml(productName || "")}</p>
<p>${escapeHtml(alert.description || "")}</p>
<p><a href="${config.appBaseUrl}/alerts">Open alerts</a></p>`,
      });
    },
  };
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
