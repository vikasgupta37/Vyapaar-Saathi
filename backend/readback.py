"""Make the monetary and calendar fields of the final English read-back verifiable."""

from datetime import date
import re
import unicodedata

SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split()


def words(n):
    if n < 20:
        return SMALL[n]
    if n < 100:
        return TENS[n // 10] + (" " + SMALL[n % 10] if n % 10 else "")
    for scale, label in [
        (10000000, "crore"),
        (100000, "lakh"),
        (1000, "thousand"),
        (100, "hundred"),
    ]:
        if n >= scale:
            return (
                words(n // scale)
                + " "
                + label
                + (" " + words(n % scale) if n % scale else "")
            )


def normalize(text):
    text = unicodedata.normalize("NFKC", text.casefold()).replace(",", "")
    text = re.sub(r"\d+", lambda m: words(int(m[0])) if len(m[0]) <= 12 else m[0], text)
    return " ".join(re.findall(r"[^\W_]+", text))


def readback(q):
    parts = [q["customer"]]
    for line in q["items"]:
        unit = line["unit"] + ("s" if line["quantity"] != 1 else "")
        parts.append(f"{words(line['quantity'])} {unit} of {line['name']}")
    day = date.fromisoformat(q["delivery"])
    parts.append(f"delivery {day.strftime('%B')} {words(day.day)} {words(day.year)}")
    rs, paise = divmod(q["total"], 100)
    parts.append(
        f"total {words(rs)} rupees" + (f" and {words(paise)} paise" if paise else "")
    )
    return ". ".join(parts) + "."
