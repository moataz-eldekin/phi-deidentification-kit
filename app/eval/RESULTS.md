# Eval results

Run 2026-12-09 22:03 against http://localhost:3147. 8 of 8 notes pass.

| Note | Result | Identifiers removed | Leaks M1 flagged | Clinical words kept | Over-removed | Dates shifted / tagged | M1 suggestions | Text to JSON calls | Cost | Time |
|---|---|---|---|---|---|---|---|---|---|---|
| 01-primary-care-visit | pass | 25 of 25 | 0 | 3 of 3 | 0 | 5 / 0 | 0 | 1 | $0.052 | 6 s |
| 02-ed-visit-transcript | pass | 17 of 17 | 0 | 4 of 4 | 0 | 1 / 1 | 0 | 1 | $0.052 | 5 s |
| 03-discharge-summary-elderly | pass | 31 of 31 | 0 | 6 of 6 | 0 | 8 / 0 | 0 | 1 | $0.052 | 4 s |
| 04-pediatric-well-visit | pass | 18 of 18 | 0 | 5 of 5 | 0 | 2 / 0 | 0 | 1 | $0.051 | 5 s |
| 05-spanish-clinic-note | pass | 18 of 18 | 0 | 2 of 2 | 0 | 3 / 0 | 0 | 1 | $0.051 | 4 s |
| 06-radiology-and-device | pass | 21 of 21 | 0 | 3 of 3 | 0 | 4 / 0 | 0 | 1 | $0.051 | 5 s |
| 07-behavioral-health-intake | pass | 20 of 20 | 0 | 2 of 2 | 0 | 3 / 0 | 3 | 1 | $0.052 | 4 s |
| 08-referral-letter | pass | 23 of 23 | 0 | 5 of 5 | 0 | 4 / 0 | 0 | 1 | $0.051 | 4 s |

Total cost $0.413. A cached rerun (--reuse) pays only the M1 leak review.

**01-primary-care-visit**
- set aside: `BlueCross PPO` (An insurance plan name is not an identifier (the member ID is))
- set aside: `2016` (A year on its own may stay under Safe Harbor)

**02-ed-visit-transcript**
- set aside: `11:40 PM` (A time of day on its own is not a date)

**03-discharge-summary-elderly**
- set aside: `CT` (A US state may stay under Safe Harbor)

**05-spanish-clinic-note**
- set aside: `CA` (A US state may stay under Safe Harbor)

**06-radiology-and-device**
- set aside: `WA` (A US state may stay under Safe Harbor)

**07-behavioral-health-intake**
- M1 suggested: `graduate student` (Combined with other details could narrow identity)
- M1 suggested: `teaches second grade` (Specific job detail combined with employer could identify)
- M1 suggested: `Instagram` (Social media platform linked to recovery account could identify patient)

**08-referral-letter**
- set aside: `1998` (A year on its own may stay under Safe Harbor)
