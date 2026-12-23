# DRAFT: Data protection impact assessment (DPIA), face search

> **DRAFT.** Not legal advice. Do not publish or connect to the site before a lawyer has reviewed it and the owner has confirmed it.

Version 0.1. Completed by: {controller or DPO}. Date: {date}.

## Description

Once the photographer enables it, the service finds faces in album photos (YuNet), creates numeric templates (SFace, 128 numbers) and stores them in the database with crops. A guest sends a selfie and the service compares it with templates of this album only. Match rule: cosine similarity ≥ 0.45.

## Necessity and proportionality

The alternative is browsing thousands of photos by hand. The feature is off by default, limited to one album, needs no account, and the selfie is not stored.

| Risk | Likelihood | Impact | Measures |
|---|---|---|---|
| A template of someone who gave no consent | high | high | off by default; notice on the card and banner; stop list; off for the EU until a lawyer has decided |
| Someone searches for another person using their photo | medium | high | search limit; only within an album already accessible; PIN; the consent covers one's own face |
| False match | medium | medium | threshold 0.45; the result is only a hint |
| Uneven accuracy between groups of people | medium | medium | measured on synthetic faces only; a test on a real consented set is needed before launch |
| Database leak | low | high | templates isolated per album, private network, encrypted backups, deletion with the album |
| Children in photos | high | high | search not available under 16; parents can have a child hidden through the photographer |

## Residual risk

Ukraine: {assessment}. EU: **high** until the basis for templates of guests without consent is settled. Prior consultation with the authority (Art. 36) may be required.

## Decision

☐ Approve ☐ Approve with conditions ☐ Do not enable. Signature: {}
