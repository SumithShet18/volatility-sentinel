from datetime import datetime, timedelta, timezone
from gdeltdoc import GdeltDoc, Filters
import time

gd = GdeltDoc()
now = datetime.now(timezone.utc)

tests = {
    "last 24h":        (now - timedelta(hours=24), now),
    "~60 days ago":    (now - timedelta(days=61), now - timedelta(days=60)),
    "2022-05 (LUNA)":  (datetime(2022, 5, 9), datetime(2022, 5, 12)),
    "2020-03 (Covid)": (datetime(2020, 3, 11), datetime(2020, 3, 14)),
}

for name, (start, end) in tests.items():
    try:
        f = Filters(keyword=["bitcoin", "crypto"], start_date=start, end_date=end, num_records=50)
        df = gd.article_search(f)
        print(f"\n=== {name}: {len(df)} articles ===")
        if len(df):
            print(df[["seendate", "domain", "title"]].head(5).to_string(index=False))
    except Exception as e:
        print(f"\n=== {name}: ERROR -> {type(e).__name__}: {e}")
    time.sleep(6)  # be polite, avoid rate limits