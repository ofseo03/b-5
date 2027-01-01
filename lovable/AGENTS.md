<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## B-Five (똑똑) sync rules
- `src/bfive/` mirrors GitHub `ofseo03/b-5` `frontend/src` (last synced at main `281ab08`, without `api/local.ts`/`api/remote.ts`); `src/server/bfive/` ports `backend/src` onto Lovable Cloud server functions. Why: the user syncs this project to that repo's `main`.
- Keep the Toki reply/card model and options in `src/server/bfive/ai.ts` unchanged when syncing. Why: user requirement.
- Realtime replaces upstream's WebSocket with Realtime broadcast: `src/server/bfive/realtime.ts` picks recipients with the visibility rules and sends content-free rings (room id, message ids) to a per-user topic derived from the server secret and session version; the client refetches through server functions. Why: users are not Supabase Auth users, so RLS/private channels cannot identify them, and payloads must never carry chat content.
- Every server write that upstream emits a 'room' or 'message' event for must `await sendRings(...)` before responding. Why: other clients only update from these rings.
- No background timers or post-response work on the server: mock-profile consent happens lazily on the next room read after `MOCK_ACCEPT_DELAY_MS`, and learn-from-chat runs alongside the reply and is awaited before responding, and the default status message (AI suggestion) is awaited when onboarding finishes. Why: serverless workers drop work after the response.
- `persona_doc` is server-only (Toki prompt); never select it into client DTOs. Why: same privacy rule as persona cards.
- Admin survey summary opens only when `ADMIN_PASSWORD` (≥4 chars) is set; otherwise 404. Why: matches upstream `main`.
- Age is a local addition not in upstream `main`: `users.age`, the rules in `src/bfive/lib/age.ts`, the sign-up field, `age` on `Me`/`PublicProfile`, and the age filter/order in `recommendations` and `swipe`. Keep it when syncing. Why: requested by the team on top of main.

- Survey groups are derived from chat_rooms.study_group; join it for summaries and ignore retained legacy group columns. Why: main now assigns groups per behavior, while historical columns must remain.
- Account removal calls delete_account after verifying the caller and awaits closed-room rings; never hard-delete user/room rows in app code. Why: main preserves conversation and research records.
- Main serialization queues hold only in-flight swipe/room tasks and release their entries before requests finish. Why: preserve request order without durable server state.
- Client RPC results go through api/request.ts, which distinguishes transport failures from application errors. Why: main keeps network outages retryable instead of treating them as lost sign-in.
- ComposerInput remeasures on value, placeholder and width changes; keep its flex minimum width zero. Why: asynchronously loaded onboarding examples must wrap without clipping or pushing the send button out.

- Deferred profiles use the authenticated deferProfile server operation and the same per-user swipe queue, without writing swipes or rooms; use its returned quota in the UI. Why: deferring consumes a daily view while keeping the profile available.

- Partition Toki history by speaker and persona owner; recipient threads and their turn count stay private until acceptance. Why: main has two independent Toki conversations per room.
- Survey status and summaries select the respondent role and that role’s room group, turns and index; never mix both roles. Why: main measures each person’s own behavior and retains legacy null recipient groups.

- Opening a room (`swipeOpen`) runs independent checks in parallel and returns the first messages; the client hands them to the next `getRoom` once instead of refetching. Rings are still awaited. Why: entering a Toki chat took ~6s with serial queries plus a second fetch.
- MessageBubble reserves the same label line for unlabeled own messages, hidden from assistive technology. Why: keep vertical bubble spacing consistent in both directions.
- Appearance is a single light/dark axis in `src/bfive/lib/theme.ts`, persisted under `b-five:theme`, with no `matchMedia` listener; a stored or legacy `'system'` value is frozen to the OS appearance once. Why: the B안 segment has no '기기 설정' cell, so the app must stop following the device after that choice.
- The welcome theme pill uses two radio buttons and a sliding thumb; stop its pointer events from bubbling to welcome navigation and persist choices through setThemePref. Why: taps and drags must choose appearance without opening signup or login.
- Onboarding back swipes preserve focused fields and vertical scroll, and suppress clicks after a horizontal drag. Why: returning must not edit or submit the form.
- Winter-sea backdrop is `src/bfive/components/Ambience.tsx`: strong layers on the first screen (`Onboarding.tsx`), one soft fixed `Ambience` in `App.tsx` behind other screens (hidden with `.welcome`, no snow in `.chat`); token colours only, `pointer-events: none`, screens stay transparent, inputs use `--field-*`. Why: inner screens looked flat; keep when syncing.
- Body text uses Pretendard, loaded by the stylesheet link in `src/routes/__root.tsx`; the self-hosted display face (the `@font-face` at the top of `src/bfive/styles.css`, 100–900 range, asset pointer in `src/assets/`) is applied only through the display selector group there. Why: one heavy weight everywhere looked too loud; the range stops synthesized bold; keep when syncing.
- `body` sets `word-break: keep-all` with `overflow-wrap: break-word` (not `anywhere`), and form controls inherit the font family. Why: the wider font split Korean words mid-word, and `anywhere` lets narrow flex items break short tokens like the age.
- In `Explore.tsx` the daily-count line (`.deck__daily`) fades out as the top "대화방" preview is pulled down. Why: both sit at the same top offset and their text overlapped; keep when syncing.
- Guide help buttons belong inside the active swipe card and my-profile card with a shared 16px inset and 40px size; chat-list help stays in the title row above the list. Why: keep controls off card borders and list content.
