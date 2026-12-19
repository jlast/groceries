type MailSection = { title: string; week: string; body: string; url: string; action: string };

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (text: string) => text.replace(/[&<>"']/g, char => entities[char]);
const dateFormatter = new Intl.DateTimeFormat("nl-NL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
function dateLabel(date: string) {
  const value = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(value.getTime()) ? date : dateFormatter.format(value);
}
const paragraphStyle = "margin:0 0 16px;color:#34443a;font-size:16px;line-height:1.55;overflow-wrap:anywhere";

function renderBody(body: string) {
  return body.trim().split(/\r?\n\s*\r?\n/).filter(Boolean).map(block => {
    const lines = block.split(/\r?\n/);
    if (lines.every(line => /^\d{4}-\d{2}-\d{2}:\s/.test(line))) {
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;background:#f3f5ed;border-radius:12px;margin:0 0 18px">${lines.map(line => {
        const date = line.slice(0, 10), meal = line.slice(12);
        return `<tr><td style="padding:11px 15px;border-bottom:1px solid #e1e7db;color:#34443a;font-size:16px;line-height:1.45;overflow-wrap:anywhere"><strong>${escape(dateLabel(date))}</strong><br>${escape(meal)}</td></tr>`;
      }).join("")}</table>`;
    }
    if (lines.every(line => /^[•-]\s/.test(line))) {
      return `<ul style="${paragraphStyle};padding-left:23px">${lines.map(line => `<li style="margin-bottom:5px">${escape(line.slice(2))}</li>`).join("")}</ul>`;
    }
    return `<p style="${paragraphStyle}">${lines.map(escape).join("<br>")}</p>`;
  }).join("");
}

export function renderNotificationEmail(subject: string, sections: MailSection[], preferencesUrl: string, unsubscribeUrl: string) {
  const content = sections.map(section => `
    <tr><td style="padding:24px 24px 28px;border-bottom:1px solid #e3e8df">
      <p style="margin:0 0 8px;color:#4f664f;font-size:13px;font-weight:bold">Bezorgweek vanaf ${escape(dateLabel(section.week))}</p>
      ${sections.length > 1 ? `<h2 style="margin:0 0 15px;color:#243b2c;font:normal 24px Georgia,serif">${escape(section.title)}</h2>` : ""}
      ${renderBody(section.body)}
      <table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#345b43" style="border-radius:8px">
        <a href="${escape(section.url)}" style="display:inline-block;padding:13px 18px;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none">${escape(section.action)}</a>
      </td></tr></table>
    </td></tr>`).join("");
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(subject)}</title></head>
<body style="margin:0;background:#f3f4ef;color:#243b2c;font-family:Arial,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f4ef"><tr><td align="center" style="padding:20px 10px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:580px;border-radius:16px;overflow:hidden;text-align:left">
      <tr><td bgcolor="#284b38" style="background:#284b38;padding:25px 24px;color:#ffffff">
        <p style="margin:0 0 10px;color:#dfebdd;font-size:15px;font-weight:bold">Weektable</p>
        <h1 style="margin:0;color:#ffffff;font:normal 29px/1.2 Georgia,serif;overflow-wrap:anywhere">${escape(subject)}</h1>
      </td></tr>
      ${content}
      <tr><td style="padding:19px 24px;color:#526357;font-size:13px;line-height:1.6">
        <p style="margin:0 0 8px">Je ontvangt deze mail omdat je Weektable-meldingen aanstaan.</p>
        <a href="${escape(preferencesUrl)}" style="color:#345b43;text-decoration:underline">Meldingen aanpassen</a>
        <span aria-hidden="true"> · </span>
        <a href="${escape(unsubscribeUrl)}" style="color:#345b43;text-decoration:underline">Afmelden</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}
