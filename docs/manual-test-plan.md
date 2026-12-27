# Manual test plan

The steps a person runs to check the console by hand. Parts 1 to 6 run offline against the mock of Sent and use only fictional businesses. Part 7 reads a real account and changes nothing.

## 1. Run the demo

1. Run `npm run demo`. It starts the mock of Sent and the console together and prints both addresses.
2. Open the console address. The top bar says "Demo: mock of Sent".
3. On Status, check that the board lists fictional businesses in different states, with the ones that need you first. Each row has a status pill that carries its status as words, a plain sentence and the next step.
4. Press the filter buttons "Needs you", "In review", "Sent is working" and "Live". Each count matches the rows shown, and the pressed button is marked as pressed.
5. Open `/healthz`. It answers `{"ok":true}`.

## 2. Walk the wizard with sample data

1. Open Register. Choose "Birch Law Office" under "Register for". It holds no US 10DLC market.
2. Press "Fill with sample data". The wizard jumps to Review and shows no errors. Any warnings are advice and do not block.
3. Go back to Business identity and clear "Legal business name". Press Next. The error appears beside the field and focus moves to it. Review lists the error with a link back to the step.
4. On the campaign step type a volume that is not a whole number, such as `1,000`. The error says to enter digits only.
5. Fix both. On Review, read the request shown as a curl command. It carries `sandbox`, a fresh `Idempotency-Key` and `x-profile-id`, and it holds no API key.
6. Choose the script "Approved" and press "File the registration". The page confirms and links to the status board.
7. On Status, "Birch Law Office" is in review. Open the review simulator, choose the business, and press "Move the review one step" until the market is live. The row changes at each step, and Activity lists each signed event.

## 3. The ACTION_NEEDED fix flow

1. On Status, find "Harbor Bike Repair". The demo seeds it as sent back for correction, with the reason code `CHANNEL_002`. To start from nothing instead, register another business with the script "Action needed, then approved" and move its review until it is sent back.
2. Open Campaigns and choose the business. The campaign shows `ACTION_NEEDED` and offers "Edit this campaign".
3. Change one field other than the volume. The page lists only the changed fields and shows the request as a curl command with just those fields.
4. Raise the volume across 2,000. The page refuses with the tier lock explanation, because a filed campaign cannot move between tiers.
5. Restore the volume. Add to the consent narrative that the box is unchecked by default and that consent is not a condition of purchase, and press "Send the correction". The campaign goes back to `PENDING_REVIEW`.
6. Move the review one step. The mock approves it because the consent narrative changed. A correction that leaves the narrative as it was is sent back again.

## 4. A declined campaign

1. On Status, find "Cedar Pet Care". The demo seeds it as declined by the carriers, and the market reads `CHANNEL_003`.
2. Open Campaigns and choose it. The campaign shows `DECLINED`, the button reads "Cannot be changed", and the page says to contact support to have it refiled.
3. Move the review again in the simulator. Nothing changes, and the note says the script ends there.

## 5. Read only mode

1. Stop the demo. Run `DEMO_KEEP_ENV=1 CONSOLE_READ_ONLY=true npm run demo`. The top bar still says demo, and the review simulator is gone.
2. On Register, Review explains that the console only reads, shows the curl command to copy and has no send button.
3. On Campaigns, the correction page shows the same explanation in place of "Send the correction".
4. Run `curl -s -X POST http://127.0.0.1:3000/api/register -H 'content-type: application/json' -d '{}'`, with the port the demo printed. It answers `403` with `writes_disabled`.

## 6. Keyboard and screen checks

1. Reload a page and press Tab once. The link "Skip to the content" appears and takes focus, and every control that takes focus afterwards shows a visible outline.
2. Tab through the main navigation. The current page is marked as current, and Enter follows a link.
3. In the wizard, reach every field and every button without a mouse. Each field has a visible label. An error is tied to its field and marks it invalid, and a warning does not.
4. After "Next" or "Back", focus moves to the heading of the step.
5. The step list disables steps you have not reached yet.
6. Zoom to 200 percent and narrow the window to 390 pixels wide. Nothing overlaps, and the page scrolls in one direction.
7. Switch the system to dark mode. Text and status pills stay readable, and no status depends on colour alone.

## 7. A real key, read only

Use a real key for reads only. Nothing here files, changes or sends.

1. Put only `SENT_DM_API_KEY` in `.env`. Leave `SENT_BASE_URL`, `DATABASE_URL` and `CONSOLE_PASSWORD` out.
2. Run `npm run board`. It prints one row for each market of the organization and of each sender profile. Compare a market you know with the Sent dashboard: status, reason code and campaigns match.
3. Run `npm run dev` and open the console. The top bar says "Read only", and the review simulator is absent.
4. On Status, the board matches the command. On Checklist, choose a country and a sender type to see the catalog of your account.
5. On Register, Review offers the curl command with `sandbox` and has no send button.
6. Run `npm run build` and then `npm start` without `CONSOLE_PASSWORD`. Every page shows "Set a password first". Set `CONSOLE_PASSWORD` and a `SESSION_SECRET` of 32 characters or more, restart, and sign in.

## Related

- [Going live](going-live.md)
- [Security](security.md)
- [How do I test 10DLC registration without filing?](how-do-i-test-10dlc-registration-without-filing.md)
- [Testing record](testing-record.md)
