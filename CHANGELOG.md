# Changelog

## 0.4.1
- Fixed a typed percentage or exact split resetting to its default after a failed save or a background update. Typing is no longer interrupted by updates, and switching tabs or scanning a receipt keeps the rest of the form.
- Fixed live updates for people who aren't Home Assistant admins, and after the panel has been in the background or the connection dropped.
- **Settle up** now only records the amount you confirmed. If the balance changed in the meantime, nothing is recorded and you are asked to check it.
- Added **Reconfigure** (Settings → Devices & services → FundSplit → ⋮) to rename the two people or change their linked HA person without losing history.
- Editing an entry with a retired category (such as Rent) no longer erases the category.
- "Spend this month" now resets at the start of a new month.
- `fundsplit.settle_up` without an `amount` now uses `date`, and reports an error if `from`/`to` don't match who owes whom, instead of ignoring them.

## 0.4.0
- New **Insights** tab: monthly spend with change vs the previous month, who paid vs whose share it was, spending by category, and a 12-month trend. Switch month with the arrows or by tapping a column. A "View as table" section shows every number.
- Entries now show who added them (a "added by ..." tag): the household member linked to the HA user, else the HA user's name, or "Automation" for service calls with no user. Editing keeps the original author. Entries added before this update have no tag.
- "Today" (default dates, this-month spend) now follows Home Assistant's timezone instead of the server clock.

## 0.3.3
- Fixed the page scrolling sideways on mobile when a description is long; long text now wraps.

## 0.3.2
- Added the Pets category.

## 0.3.1
- Fixed a stale cached panel script causing "required key not provided at 'item_id'" after updating. The panel URL now includes the version.

## 0.3.0
- Added editing: tap ✎ on any expense or settlement to change it. Balances update straight away.
- New service `fundsplit.update_expense` and event `fundsplit_item_updated`.

## 0.2.0
- Fixed: deleting an entry failed with "expected str at 'id'" (the websocket field clashed with the message id; it is now `item_id`).
- Removed the Rent and Utilities categories; added Cannabis. Existing entries keep their old category text.

## 0.1.x
- Receipt scanning via Home Assistant AI Task.
- Initial release: ledger, sensors, services, sidebar panel.
