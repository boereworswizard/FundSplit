"""Tests against real Home Assistant (skipped if its test plugin isn't installed)."""

from pathlib import Path
import sys
from unittest.mock import patch

import pytest

pytest.importorskip("pytest_homeassistant_custom_component")

sys.path.insert(0, str(Path(__file__).parent.parent))
import custom_components  # noqa: E402, F401 (makes HA look in this repo)
from homeassistant.exceptions import ServiceValidationError  # noqa: E402
from pytest_homeassistant_custom_component.common import (  # noqa: E402
    MockConfigEntry,
    async_fire_time_changed,
)

DOMAIN = "fundsplit"
MONTH_SENSOR = "sensor.fundsplit_spend_this_month"


@pytest.fixture
async def entry(hass, hass_storage, enable_custom_integrations):
    with (
        patch("homeassistant.components.frontend.async_setup", return_value=True),
        patch("homeassistant.components.panel_custom.async_register_panel"),
        patch("homeassistant.components.frontend.async_remove_panel"),
    ):
        entry = MockConfigEntry(
            domain=DOMAIN,
            unique_id=DOMAIN,
            data={
                "members": [
                    {"id": "a", "name": "Alex", "person": None},
                    {"id": "s", "name": "Sam", "person": "person.sam"},
                ]
            },
        )
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        yield entry


def _ledger(hass, entry):
    return hass.data[DOMAIN][entry.entry_id].ledger


async def _call(hass, service, **data):
    await hass.services.async_call(DOMAIN, service, data, blocking=True)
    await hass.async_block_till_done()


async def _add(hass, amount=100):
    await _call(hass, "add_expense", description="Food", amount=amount, paid_by="Alex")


async def test_non_admin_gets_live_updates(
    hass, entry, hass_ws_client, hass_read_only_access_token
):
    client = await hass_ws_client(hass, hass_read_only_access_token)
    await client.send_json_auto_id({"type": "fundsplit/subscribe"})
    reply = await client.receive_json()
    assert reply["success"]

    await _add(hass)
    event = await client.receive_json()
    assert (event["type"], event["id"]) == ("event", reply["id"])

    await client.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": reply["id"]}
    )
    assert (await client.receive_json())["success"]


async def test_ws_settle_records_only_the_confirmed_amount(hass, entry, hass_ws_client):
    client = await hass_ws_client(hass)
    msg = {"type": "fundsplit/settle", "from": "s", "to": "a", "expected_cents": 5000}
    await _add(hass)
    await _add(hass, 60)  # the balance moves to R80 while "R50?" is on screen
    await client.send_json_auto_id(msg)
    reply = await client.receive_json()
    assert not reply["success"] and "balance has changed" in reply["error"]["message"]
    assert _ledger(hass, entry).settlements == []

    await client.send_json_auto_id({**msg, "expected_cents": 8000})
    assert (await client.receive_json())["result"]["payments"] == []


async def test_settle_up_service_honours_its_fields(hass, entry):
    await _add(hass)
    with pytest.raises(ServiceValidationError, match="Sam owes Alex"):
        await _call(hass, "settle_up", **{"from": "Alex", "to": "Sam"})
    assert _ledger(hass, entry).settlements == []

    await _call(hass, "settle_up", date="2026-01-01")
    (settlement,) = _ledger(hass, entry).settlements
    assert (settlement["from"], settlement["amount"]) == ("s", 5000)
    assert settlement["date"] == "2026-01-01"


async def test_month_spend_resets_at_local_midnight(hass, entry, freezer):
    await hass.config.async_set_time_zone("Africa/Johannesburg")
    freezer.move_to("2026-12-31 21:59:00+00:00")  # 23:59 in Johannesburg
    # Re-create the sensor so its timer is scheduled from the frozen clock.
    assert await hass.config_entries.async_reload(entry.entry_id)
    await _add(hass)
    assert float(hass.states.get(MONTH_SENSOR).state) == 100

    freezer.move_to("2026-12-31 22:00:01+00:00")
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert float(hass.states.get(MONTH_SENSOR).state) == 0


async def test_reconfigure_keeps_history(hass, entry):
    await _add(hass)
    flow = await entry.start_reconfigure_flow(hass)
    assert (flow["type"], flow["step_id"]) == ("form", "reconfigure")

    flow = await hass.config_entries.flow.async_configure(
        flow["flow_id"], {"name_1": "Sam", "name_2": "sam"}
    )
    assert flow["errors"] == {"base": "same_name"}

    # Sam's person is left out, which unlinks it.
    flow = await hass.config_entries.flow.async_configure(
        flow["flow_id"],
        {"name_1": "Lex", "person_1": "person.lex", "name_2": "Sam"},
    )
    await hass.async_block_till_done()
    assert flow["reason"] == "reconfigure_successful"
    ledger = _ledger(hass, entry)
    assert ledger.members == [
        {"id": "a", "name": "Lex", "person": "person.lex"},
        {"id": "s", "name": "Sam", "person": None},
    ]
    assert ledger.balances() == {"a": 5000, "s": -5000}
    assert hass.states.get("sensor.fundsplit_outstanding").attributes["debtor"] == "Sam"
