import { unsubscribeNotifications, validUnsubscribeToken } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function page(title: string, text: string, token?: string, status = 200) {
  return new Response(`<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Weektable</title><style>body{margin:0;padding:24px;background:#f6f8f2;color:#253f30;font:16px/1.7 system-ui}main{max-width:520px;margin:10vh auto;background:white;border:1px solid #dfe5da;border-radius:12px;padding:32px}h1{font-size:26px}button,a{color:#315d3b}button{background:#315d3b;color:white;padding:12px 18px;border:0;border-radius:6px;font:inherit;cursor:pointer}</style></head><body><main><strong>weektable.</strong><h1>${title}</h1><p>${text}</p>${token ? `<form method="post" action="/email/unsubscribe?token=${token}"><button>Alle e-mailmeldingen afmelden</button></form>` : ""}<p><a href="/?tab=household">Naar Weektable-instellingen</a></p></main></body></html>`, {
    status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" },
  });
}
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") || "";
  // GET only shows a confirmation: mail scanners must not silently unsubscribe someone.
  if (!validUnsubscribeToken(token)) return page("Deze afmeldlink is niet geldig", "Open de link uit je meest recente mail of wijzig je voorkeuren na het inloggen.", undefined, 400);
  return page("E-mailmeldingen afmelden", "Hiermee zet je alle Weektable-mails voor jouw account uit. De voorkeuren van andere gezinsleden blijven behouden. Je hoeft niet in te loggen.", token);
}
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token") || "";
  // The unguessable token authorizes only opt-out, including RFC 8058 one-click requests.
  if (!unsubscribeNotifications(token)) return page("Deze afmeldlink is niet geldig", "Wijzig je voorkeuren na het inloggen.", undefined, 400);
  return page("Je bent afgemeld", "Je ontvangt geen Weektable-mails meer. Je kunt je eigen meldingen later weer aanzetten in de instellingen.");
}
