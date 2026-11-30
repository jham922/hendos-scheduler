# Scheduling App Rules Spec

## Purpose and scope

The app writes a weekly draft schedule for Hendo's Barrel House hourly staff. A manager reviews it, adjusts it and publishes it in Sling. The app never publishes.

- **Data in:** sales by hour from Toast, plus the schedule template, employees, positions, availability, approved time off and past schedules from Sling. An agent signs in and exports these each week; no API credentials.
- **Data out:** the Sling template loaded for the week with only the needed changes applied, left unpublished, plus a change list and a report of every rule flag.
- **Positions scheduled:** phase 1 covers server, host, bartender, bar back, expo and busser. Cooks and dishwashers come later, once front of house is dialed in. Until then the template's kitchen shifts are left as they are.

## Weekly flow

The Sling schedule template is the starting point every week. The app only decides what to change.

1. The agent exports the template, roster, availability, approved time off and Toast sales by hour into Supabase.
2. The app builds the forecast and checks the template against every rule for that week.
3. The app produces a change list: each add, remove or swap with its reason and labor % impact.
4. The agent loads the template for the week in Sling and makes only the listed changes. Shifts stay unpublished.
5. A manager reviews the week in Sling, adjusts it and publishes it.

## Shifts

There are two shifts a day. Sunday day and night overlap by 30 minutes for handoff.

| Day | Day shift | Night shift |
|---|---|---|
| Monday to Thursday | 10:30a to 5:30p | 5:00p to 10:00p |
| Friday and Saturday | 10:30a to 5:30p | 5:00p to 12:30a |
| Sunday | 9:30a to 4:30p | 4:00p to 10:00p |

Closed Thanksgiving and Christmas Day. The app schedules no one on those dates.

## Staffing rules

Every shift meets its minimums before anything else is considered.

| Position | Day minimum | Night minimum |
|---|---|---|
| Server | 2 | 2 |
| Host | 1 | 1 |
| Bartender | 1 | 1 |
| Bar back | 1 | 1 |
| Expo | 0 | 1 |
| Busser | 0 | 1 |
| Cook | 2 | 2 |
| Dishwasher | 1 | 1 |

Cook and dishwasher minimums apply once the kitchen is added in a later phase.

- **Availability:** never schedule anyone during unavailability or approved time off in Sling. Managers approve or deny requests in Sling.
- **Positions:** only schedule employees in positions they are classified for in Sling.
- **One shift per day:** no employee works more than one shift in a business day.
- **Unfilled minimums:** if no available, qualified employee exists, leave the shift open and flag it.

## Labor cap

Phase 1: front of house labor for each shift stays at or under 15% of that shift's forecasted revenue. Once cooks and dishwashers are added, the cap becomes 25% for all hourly labor.

- **Counts toward the cap:** front of house hourly staff in phase 1. Once the kitchen is added, all hourly staff including cooks and dishwashers.
- **Excluded:** chefs and managers.
- **Cost basis:** base wages only (scheduled hours times hourly rate). No payroll tax, benefits or workers' comp.
- **Minimums win:** if minimum staffing alone exceeds the cap, schedule the minimums anyway and flag the shift with its projected labor %.
- **Above minimums:** add staff only while the shift stays at or under the cap.

## Revenue forecasting

The forecast is built by hour from Toast, then rolled up to each shift.

| Day type | 4 week trend | Same date last year |
|---|---|---|
| Standard day | 65% | 35% |
| Holiday | 15% | 85% |

- **4 week trend:** average sales by hour for the same weekday over the last 4 weeks.
- **Last year:** sales by hour on the same calendar date last year.
- **Moving holidays:** Easter, Mother's Day, Father's Day, Memorial Day, Labor Day and Presidents Day are matched to the same holiday last year, not the calendar date.
- **Holidays:** Christmas Eve, New Year's Eve, New Year's Day, Easter, Mother's Day, Father's Day, Memorial Day, 4th of July, Labor Day, Presidents Day, Halloween.
- **Closed:** Thanksgiving and Christmas Day. No forecast, no schedule.
- **Shift revenue:** the sum of hourly forecasts inside that shift's hours.

## Staffing above minimums

The app learns how many people each position needs at a given sales level from past schedules and Toast sales.

1. Pull past published schedules from Sling and actual sales from Toast for the same shifts.
2. For each position and shift type, find the typical headcount at each sales range.
3. Apply that to the forecast to set target headcount, never below the minimums.
4. Trim extra staff if the shift would go over the labor cap.
5. Managers fine tune with custom guidelines and manual edits before publishing.

## Schedule consistency

Whenever possible, each employee keeps the same shifts and days off week to week. The Sling template is the baseline, and the app changes it only when a rule requires it.

Exceptions where a change is allowed:

- Covering an open shift the employee is available for
- Extra staffing for a holiday or special event

## California labor law

The app follows all California labor laws and flags anything it cannot avoid. Confirm the details with HR or employment counsel before launch.

- **Daily overtime:** not triggered, since one shift per day keeps every shift at 7.5 hours or less.
- **Weekly overtime:** block any schedule over 40 hours a week unless a manager approves.
- **7th consecutive day:** never schedule 7 days in a row.
- **Meal breaks:** every shift runs over 5 hours, so each needs a 30 minute meal break starting before the end of the 5th hour.
- **Rest breaks:** a paid 10 minute rest break per 4 hours worked, or major fraction of 4 hours.
- **Close then open:** Friday and Saturday closes end at 12:30a. Avoid putting that employee on the next day shift where possible.

## Custom guidelines

Managers can add their own scheduling guidelines in plain language, each set to apply once or to every schedule.

| Field | What it holds |
|---|---|
| Guideline | The rule in plain words, e.g. "Add 1 bartender Friday night" or "Keep Alex off Mondays" |
| Applies to | One time (a specific date or week) or Recurring (every schedule) |
| Date range | For one time guidelines; optional end date for recurring ones |
| Scope | Optional: position, shift, day of week or employee |
| Created by | Manager name and date |
| Active | On or off, so recurring guidelines can be paused without deleting them |

- One time guidelines expire automatically after their date range.
- Guidelines rank below legal rules, availability and minimums. A guideline that conflicts with those is skipped and flagged.
- The draft report lists which guidelines were applied.

## Output, approval and rule priority

The agent loads the template each week and applies the change list, leaving every shift unpublished. Only a manager can review and publish it.

When rules conflict, the app follows this order:

1. Closed days, availability and approved time off
2. California labor law
3. Minimum staffing
4. One shift per day
5. Custom guidelines
6. Labor cap per shift (15% front of house in phase 1)
7. Schedule consistency

Every draft comes with a flag report listing:

- Shifts over the labor cap and their projected %
- Open shifts with no qualified, available employee
- Overtime or close then open conflicts
- Guidelines that were skipped and why

Build check: give the agent a Sling login that can edit shifts but not publish, if Sling's permission levels allow it. Then publishing is blocked by Sling, not just by instruction.

## Future phase and open items

**Team member rankings (on hold):** top ranked employees get the most shifts, down to the bottom. Do not build until Jennifer says it is ready.

Open items:

- [ ] Are security, event staff or production staff scheduled here, or only the positions above?
- [ ] Do non-holiday special events (fight nights, concerts, private events) use holiday weighting, or a manual forecast?
- [ ] Should unusual days (closures, one off events) be left out of the 4 week trend?
- [ ] Forecast fallback when there is no sales data for the same date last year
- [ ] When the app makes the same change several weeks in a row, should it suggest a template update for a manager to approve?

## Learning layer (later phases; store the data from day one)

The app learns from results, but only inside the hard rules. Phase 1 builds no learning logic. It only stores the history so it exists when the logic arrives.

1. **Learn from manager edits (best payoff).** Every time a manager changes the draft before publishing, compare the draft to the published version and store the differences. Patterns such as "they always add a bartender on Saturday after 8" or "they always cut the second host on Tuesday lunch" become suggested recurring guidelines. A manager approves or rejects each one. This is the least risky kind of learning because a person approves every new rule.
2. **Learn the forecast from actual results.** Each week, compare forecasted to actual sales by day and daypart. Start simple: a baseline by day of week and hour (rolling 6 to 8 week average), multipliers for tagged event types (fight nights, live music, private events, holidays), and a patio weather adjustment if it matters. Multipliers move toward what really happened each week. No machine learning until there is a year or more of clean data.
3. **Learn staffing ratios.** From sales or covers and the staff who actually clocked in, learn what each position can handle (for example, one bartender per $X an hour before service slows). That replaces a guess and makes the labor cap realistic.
4. **Learn reliability, carefully.** Call-outs, late clock-ins and shift swaps per person can help predict where backup coverage is needed. It must never quietly cut anyone's hours (hidden favoritism, and a legal problem in California). Keep it separate from rankings, and visible to managers.

Rules for the learning layer:

- **Hard rules are never learned.** California labor law, minimum staffing, one shift per day and closed days stay fixed. Learning only adjusts the forecast and the suggestions inside those limits.
- **Show the reason.** Every suggestion says why, for example "added a server Friday 7 to 10; last 6 Fridays averaged 22% above forecast."
- **Have enough data before changing anything.** Require a minimum number of matching weeks before a pattern changes the draft.
- **Store everything from day one.** Forecast vs. actual, draft vs. published, and scheduled vs. clocked hours go into Supabase tables now, even before the learning logic exists.
