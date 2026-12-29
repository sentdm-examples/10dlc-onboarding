# Documentation

Pages that answer a question:

- [What is 10DLC and do I need it?](what-is-10dlc-and-do-i-need-it.md): what the registration is, who must file it, brand and campaign, and what a send does without it
- [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md): the brand fields, `validateBrand`, `POST /v3/channels/sms` and the vetting that comes back
- [Which brand type and use case do I pick for 10DLC?](which-brand-type-and-use-case-do-i-pick-for-10dlc.md): the allowed values of the catalog and the rules checked before a send
- [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md): campaign fields, use cases, volume, `registerTenDlc` and adding a campaign to a market
- [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md): the reason codes, reading what is outstanding and sending a correction
- [How do I check my 10DLC vetting score?](how-do-i-check-my-10dlc-vetting-score.md): `compliance.brand.vetting`, its five statuses and what carriers read
- [How do I register 10DLC campaigns for each customer of a platform?](how-do-i-register-10dlc-campaigns-for-each-customer-of-a-platform.md): sender profiles, `x-profile-id`, inherited and dedicated registrations
- [What do carriers require for 10DLC opt in and help messages?](what-do-carriers-require-for-10dlc-opt-in-and-help-messages.md): the opt in form, the three autoresponses and the checks that find gaps
- [How long does 10DLC approval take?](how-long-does-10dlc-approval-take.md): what the Sent docs say about each wait, and how to be told when it ends
- [How do I test 10DLC registration without filing?](how-do-i-test-10dlc-registration-without-filing.md): the offline mock, scripted lifecycles, `sandbox`, the sandbox mode of the console on a real key and the read only guard
- [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md): the `channel` events, signature checks, deduplication and `watchMarket`

Reference:

- [Architecture](architecture.md): which file decides what, the three modes, the state machine and where each Sent endpoint is called
- [Going live](going-live.md): from `.env` to the board on a real key, the settings, the webhook and each host
- [FAQ](faq.md): short answers to the questions people ask first
- [Limitations](limitations.md): what the console and the library cover and what is outside their scope
- [Security](security.md): what the code checks and where, and what is stored
- [Manual test plan](manual-test-plan.md): the steps a person runs by hand
- [Testing record](testing-record.md): what ran, when, and with what result
