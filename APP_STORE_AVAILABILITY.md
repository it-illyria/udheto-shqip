# App Store availability issue — Belgium vs Albania

## Symptom

On an iPhone configured for the **Belgium** App Store region, searching for
Udhëto Shqip returns "not found." On an iPhone configured for the
**Albania** region, the app is found and installs normally.

This is not a bug in this repository — the website has no App Store
metadata, fastlane config, or territory settings. This is entirely
controlled in **App Store Connect**.

## Most likely cause

Apps default to **"All Countries and Regions"** on first submission, but
this is often narrowed accidentally, or scoped to a single territory
during initial setup/testing and never widened.

## How to check / fix

1. Go to **App Store Connect → My Apps → Udhëto Shqip → Pricing and
   Availability**.
2. Under **Availability**, click **Manage** next to territories.
3. If it's set to specific countries instead of **"All Countries and
   Regions"**, that's the cause — Belgium is excluded, Albania is
   included.
4. Add Belgium (or switch back to all territories) and save.
   **Propagation can take a few hours up to ~24h** to reflect on the
   actual storefront.

## Other possible causes (same symptom: found in region A, not in region B)

- **Phased release / staged rollout** — usually shows an old version
  rather than "not found," but worth ruling out.
- **EU Digital Services Act (DSA) "Trader" status** — Apple requires EU
  storefronts specifically to have a completed trader/business
  declaration. Missing this can silently pull an app from EU
  countries (Belgium included) while leaving non-EU countries
  (Albania) unaffected. Check **App Store Connect → Business/Trader
  compliance** section.
- **App Privacy / Data Use declarations** — incomplete or inconsistent
  declarations can also cause EU-specific holds.
- **Localization requirements** — some territories require at least
  one supported language/localization matching that region. Unlikely
  to be the cause here, but worth confirming if the above don't
  resolve it.

## Best guess

Since Belgium is in the EU and Albania is not, the **EU DSA
Trader/compliance declaration** is the strongest candidate — Apple has
been actively enforcing this for EU-region storefronts.

## Next step

Check **Pricing and Availability → territories** first (quickest to
verify), then the **Trader/compliance** section if territories look
correct.
