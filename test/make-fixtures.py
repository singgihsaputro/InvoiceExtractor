"""Generates the small PDFs in test/fixtures used by extract.test.js (python3 test/make-fixtures.py)."""
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

OUT = Path(__file__).parent / "fixtures"


def page(name, rows):
    c = canvas.Canvas(str(OUT / name), pagesize=A4)
    for x, y, text, size in rows:
        c.setFont("Helvetica-Bold" if size > 11 else "Helvetica", size)
        c.drawString(x, y, text)
    c.save()


def lines(x, y, texts, size=10, step=14):
    return [(x, y - i * step, t, size) for i, t in enumerate(texts)]


page("invoice_eur.pdf", [
    *lines(50, 800, ["Nordlicht Design GmbH", "Hauptstrasse 12", "10115 Berlin, Germany", "VAT No: DE123456789",
                     "Email: billing@nordlicht.example", "Phone: +49 30 1234567"]),
    (380, 800, "INVOICE", 20),
    *lines(380, 770, ["Invoice No: NL-2026-0042", "Invoice Date: 05.03.2026", "Payment Terms: Net 30", "PO Number: PO-7781"]),
    (50, 690, "Bill To:", 10),
    *lines(50, 676, ["Acme Retail Ltd", "1 Market Street", "Dublin, Ireland"]),
    (50, 610, "Description", 10), (300, 610, "Qty", 10), (360, 610, "Unit Price", 10), (470, 610, "Amount", 10),
    (50, 592, "Logo design", 10), (300, 592, "1", 10), (360, 592, "1.200,00", 10), (470, 592, "1.200,00", 10),
    (50, 578, "Business cards", 10), (300, 578, "500", 10), (360, 578, "0,50", 10), (470, 578, "250,00", 10),
    (50, 564, "Brand guidelines (hours)", 10), (300, 564, "10", 10), (360, 564, "80,00", 10), (470, 564, "800,00", 10),
    (360, 530, "Subtotal", 10), (470, 530, "2.250,00", 10),
    (360, 516, "Discount", 10), (470, 516, "-250,00", 10),
    (360, 502, "VAT 19%", 10), (470, 502, "380,00", 10),
    (360, 488, "Total EUR", 12), (470, 488, "2.380,00", 12),
    (360, 474, "Amount Paid", 10), (470, 474, "1.000,00", 10),
    (360, 460, "Balance Due", 10), (470, 460, "1.380,00", 10),
    *lines(50, 400, ["Bank: Deutsche Bank", "Account Name: Nordlicht Design GmbH",
                     "IBAN: DE89 3704 0044 0532 0130 00", "SWIFT: DEUTDEFF"]),
])

page("resume.pdf", [
    (50, 800, "Jane Doe - Curriculum Vitae", 18),
    *lines(50, 770, ["Email: jane@example.com   Phone: +1 555 0100", "", "Work Experience",
                     "2020 - 2026  Senior Accountant, Acme Corp", "Prepared invoices and monthly reports, total budget $2,000,000.",
                     "", "Education", "2016  BSc Accounting, State University", "", "Skills", "Excel, SAP, invoicing"]),
])

page("quotation.pdf", [
    (50, 800, "Bright Solar Pte Ltd", 14),
    (380, 800, "QUOTATION", 18),
    *lines(380, 776, ["Quote No: Q-1009", "Date: 2026-11-02", "Valid until: 2026-12-02"]),
    *lines(50, 700, ["Description      Qty      Amount", "Solar panel 400W      10      4,000.00", "Total SGD      4,000.00"]),
])
