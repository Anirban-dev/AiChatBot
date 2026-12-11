"""Date helpers used to build the request-scoped system prompt."""

import pendulum
import pytest

from utils import current_date as cd

IST = pendulum.timezone("Asia/Kolkata")


@pytest.fixture
def fixed_now(monkeypatch):
    def _set(year, month, day, hour=10, minute=30):
        dt = pendulum.datetime(year, month, day, hour, minute, tz=IST)
        monkeypatch.setattr(
            cd.pendulum,
            "now",
            lambda tz=None: dt.in_timezone(tz) if tz else dt,
        )
        return dt

    return _set


def test_date_fields_for_a_known_day(fixed_now):
    fixed_now(2026, 5, 6)

    assert cd.get_current_date() == "2026-05-06"
    assert cd.get_current_datetime() == "2026-05-06 10:30:00"
    assert cd.get_current_time() == "10:30:00"
    assert cd.get_current_date_formatted() == "Wednesday, 6 May 2026"
    assert cd.get_current_year() == "2026"
    assert cd.get_current_month() == "May 2026"
    assert cd.get_current_day_of_week() == "Wednesday"
    assert cd.get_current_day_of_month() == "06"
    assert cd.get_current_quarter() == "Q2"
    assert cd.get_current_week_number() == "19"
    assert cd.get_current_season() == "Spring"
    # Indian fiscal year starts in April.
    assert cd.get_current_fiscal_year() == "FY2027"


def test_fiscal_year_and_season_before_april(fixed_now):
    fixed_now(2026, 1, 15)

    assert cd.get_current_fiscal_year() == "FY2026"
    assert cd.get_current_season() == "Winter"
    assert cd.get_current_quarter() == "Q1"


def test_winter_covers_december(fixed_now):
    fixed_now(2026, 12, 1)
    assert cd.get_current_season() == "Winter"
    assert cd.get_current_fiscal_year() == "FY2027"


def test_date_info_exposes_all_prompt_fields(fixed_now):
    fixed_now(2026, 5, 6)
    info = cd.get_current_date_info()

    assert set(info) == {
        "date",
        "datetime",
        "time",
        "formatted_date",
        "year",
        "month",
        "day_of_week",
        "day_of_month",
        "week_number",
        "quarter",
        "fiscal_year",
        "season",
    }


def test_llm_block_contains_the_fresh_date(fixed_now):
    fixed_now(2026, 5, 6)
    block = cd.format_current_date_for_llm()

    assert "Wednesday, 6 May 2026" in block
    assert "2026-05-06" in block
    assert "FY2027" in block
