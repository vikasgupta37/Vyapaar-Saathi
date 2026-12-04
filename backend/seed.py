"""Fictional demo data. Prices are per individual sale unit, in paise."""

PRODUCTS = [
    ("Detergent powder", "detergent|surf|सर्फ", 12, 5000, 360),
    ("Detergent bar", "washing bar|साबुन की टिकिया", 24, 2000, 18),
    ("Sunflower oil", "oil|tel|तेल", 12, 13800, 144),
    ("Mustard oil", "oil|sarson|सरसों तेल", 12, 15400, 96),
    ("Basmati rice", "rice|chawal|चावल", 10, 9500, 160),
    ("Wheat flour", "atta|आटा", 6, 19000, 54),
    ("Tea leaves", "tea|chai|चाय", 24, 6400, 240),
    ("Iodised salt", "salt|namak|नमक", 20, 2200, 14),
    ("Toor dal", "dal|arhar|दाल", 10, 14600, 80),
    ("Cane sugar", "sugar|chini|चीनी", 20, 4400, 140),
    ("Glucose biscuits", "biscuits|biskut|बिस्कुट", 48, 1000, 480),
    ("Dishwash liquid", "dishwash|bartan|बर्तन", 12, 7200, 72),
]
CUSTOMERS = [
    "Sharma Stores · Civil Lines",
    "Sharma Stores · Model Town",
    "Mehta Mart",
    "Ravi Kirana",
    "Lotus Retail",
    "Anand Bazaar",
    "Goyal Traders",
    "Neel General Store",
]
CUSTOMER_HINDI = [
    "शर्मा स्टोर्स सिविल लाइंस",
    "शर्मा स्टोर्स मॉडल टाउन",
    "मेहता मार्ट",
    "रवि किराना",
    "लोटस रिटेल",
    "आनंद बाजार",
    "गोयल ट्रेडर्स",
    "नील जनरल स्टोर",
]


def seed(tx):
    if tx.get("organizations", "profile"):
        for i, name in enumerate(CUSTOMERS, 1):
            existing = tx.get("customers", f"C{i:02}")
            if existing and existing["name"] == name and "aliases" not in existing:
                tx.put("customers", {**existing, "aliases": [CUSTOMER_HINDI[i - 1]]})
        return
    tx.put(
        "organizations",
        {"id": "profile", "name": "Medha Wholesale", "timezone": "Asia/Kolkata"},
    )
    for role in ("clerk", "manager"):
        tx.put("users", {"id": "local-" + role, "role": role})
    for i, name in enumerate(CUSTOMERS, 1):
        tx.put(
            "customers",
            {
                "id": f"C{i:02}",
                "name": name,
                "limit": 5000000,
                "aliases": [CUSTOMER_HINDI[i - 1]],
                "receivables": 4900000 if i == 1 else 500000,
                "committed": 0,
                "prices": {"P01": 4750 if i == 1 else 4900},
            },
        )
    for i, (name, alias, pack, price, qty) in enumerate(PRODUCTS, 1):
        key = f"P{i:02}"
        tx.put(
            "products",
            {
                "id": key,
                "name": name,
                "aliases": alias.split("|"),
                "pack": pack,
                "price": price,
            },
        )
        tx.put("inventory", {"id": key, "on_hand": qty, "reserved": 0})
