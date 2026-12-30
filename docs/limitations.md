# Limitations

What the console and the library cover, and what is outside their scope. Each fact below is a property of the product, not a status.

## What they cover

1. US `TEN_DLC` registration: the brand and the campaign, validated against the compliance catalog and the registration guide, then sent as `POST /v3/channels/sms` or, for a further campaign, `POST /v3/channels/sms/US/TEN_DLC/campaigns`.
2. Campaign corrections: `PATCH /v3/channels/sms/US/TEN_DLC/campaigns/{campaignId}` with only the fields that changed, for a campaign Sent sent back as `ACTION_NEEDED`. The library also corrects brand fields with `patchBrand`.
3. A status board for every SMS market of the organization and of each of its sender profiles, in every country and for every sender type, from read requests.
4. A checklist for any country and sender type that the compliance catalog lists. The US and GB catalogs are bundled, and with a key the console reads the live catalog of the account.
5. Each market's status, reason code, campaigns and brand vetting, explained in plain words with the Sent docs page each sentence comes from.
6. The `channel` webhook: signature check over raw bytes, the replay window, deduplication on `webhook-id` or, for version 1, a hash of the body, redacted storage, and a timeline for each market. `watchMarket` polls where no webhook can reach the host.
7. Registrations for sender profiles: every call takes a profile id and sends it as `x-profile-id`. A profile can register its own brand and campaign or inherit the organization's.
8. An offline mock of Sent with scripted lifecycles, for development and demos.

## What they do not do

1. The console files nothing with a real account. With a real key it reads, and it shows each write as a curl command with `sandbox` set. With `CONSOLE_SANDBOX_WRITES=true` it also sends each write with `sandbox: true`, so Sent validates it and answers, and nothing is filed. Registrations are filed only into the offline mock.
2. They do not provision numbers. Numbers are acquired by Sent after the carriers approve a campaign, and adding numbers to a campaign is a separate Sent endpoint that this repository does not call.
3. They do not upload documents. Markets that ask for documents list them in the checklist, and the files go to Sent in a multipart request that is outside this repository.
4. They do not register RCS or WhatsApp. Those channels have their own statuses and their own registrations at Sent.
5. They do not send messages. A registration is a prerequisite for sending, and sending uses other Sent endpoints.
6. The wizard registers US `TEN_DLC` markets. Other countries and sender types appear on the board and in the checklist, and they are registered through Sent outside this console.
7. They do not delete a campaign. The current market API of Sent has no campaign DELETE.
8. They do not change who owns a registration. A campaign inherited from the organization is changed only by the organization.
9. The console has one shared password and no user accounts. Anyone who signs in sees the same data.
10. The console reads the first `BOARD_MAX_PROFILES` sender profiles, 50 unless you set it, and the board says when more exist.
11. The vetting score is shown as Sent reports it. The library does not request a vet or change one.

## Related

- [Architecture](architecture.md)
- [Security](security.md)
- [Going live](going-live.md)
- [FAQ](faq.md)
