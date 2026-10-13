import pendulum

_IST = pendulum.timezone("Asia/Kolkata")

def get_current_date() -> str:
    return pendulum.now(_IST).format("YYYY-MM-DD")

def get_current_datetime() -> str:
    return pendulum.now(_IST).format("YYYY-MM-DD HH:mm:ss")

def get_current_time() -> str:
    return pendulum.now(_IST).format("HH:mm:ss")

def get_current_date_formatted() -> str:
    return pendulum.now(_IST).format("dddd, D MMMM YYYY")

def get_current_year() -> str:
    return pendulum.now(_IST).format("YYYY")

def get_current_month() -> str:
    return pendulum.now(_IST).format("MMMM YYYY")

def get_current_day_of_week() -> str:
    return pendulum.now(_IST).format("dddd")

def get_current_day_of_month() -> str:
    return pendulum.now(_IST).format("DD")

def get_current_week_number() -> str:
    return str(pendulum.now(_IST).week_of_year)

def get_current_quarter() -> str:
    return f"Q{pendulum.now(_IST).quarter}"

def get_current_fiscal_year() -> str:
    now = pendulum.now(_IST)
    return f"FY{now.year + 1}" if now.month >= 4 else f"FY{now.year}"

def get_current_season() -> str:
    month = pendulum.now(_IST).month
    if month in [12, 1, 2]:
        return "Winter"
    elif month in [3, 4, 5]:
        return "Spring"
    elif month in [6, 7, 8]:
        return "Summer"
    else:
        return "Autumn"

def get_current_date_info() -> dict:
    return {
        "date": get_current_date(),
        "datetime": get_current_datetime(),
        "time": get_current_time(),
        "formatted_date": get_current_date_formatted(),
        "year": get_current_year(),
        "month": get_current_month(),
        "day_of_week": get_current_day_of_week(),
        "day_of_month": get_current_day_of_month(),
        "week_number": get_current_week_number(),
        "quarter": get_current_quarter(),
        "fiscal_year": get_current_fiscal_year(),
        "season": get_current_season(),
    }

def format_current_date_for_llm() -> str:
    info = get_current_date_info()
    return f"""
 ━━━━ CURRENT DATE INFORMATION ━━━━
- Today's date: {info['formatted_date']} ({info['date']})
- Year: {info['year']}
- Quarter: {info['quarter']}
- Fiscal Year: {info['fiscal_year']}
- Season: {info['season']}
- Week: {info['week_number']}
- Day: {info['day_of_week']}, {info['day_of_month']}

Use this information to provide accurate, up-to-date responses.
Do not hallucinate dates or events that have not occurred yet.
Do not reference events that have already occurred.
 """

__all__ = [
    "get_current_date",
    "get_current_datetime",
    "get_current_time",
    "get_current_date_formatted",
    "get_current_year",
    "get_current_month",
    "get_current_day_of_week",
    "get_current_day_of_month",
    "get_current_week_number",
    "get_current_quarter",
    "get_current_fiscal_year",
    "get_current_season",
    "get_current_date_info",
    "format_current_date_for_llm",
]
