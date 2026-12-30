#!/usr/bin/env python3
"""Makes the starter files of the Office page, in public/office/. The files are in git: run this only to change them.

Needs openpyxl, python-docx, python-pptx and Pillow. The measured values are made up, and always the same.
"""
import io
import random
from pathlib import Path

import docx
import openpyxl
import pptx
from docx.shared import Cm, Pt as DocPt
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from PIL import Image, ImageDraw, ImageFont
from pptx.util import Cm as SlideCm, Pt

OUT = Path(__file__).resolve().parent.parent / "public" / "office"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans{}.ttf"

TEMPERATURES = [-20, 0, 25, 40, 60]
LOADS = [10, 50, 100, 200, 300, 500]
LIMITS = {10: 3.28, 50: 3.27, 100: 3.26, 200: 3.24, 300: 3.22, 500: 3.18}


def readings():
    """Four boards at five temperatures and six loads, in a mixed order. Board C has a weak joint that shows when it is hot.

    Two readings of board C at 60 °C, which both fail, stand first and last, and the last has the lowest output and the
    highest ripple. So a formula whose range ends a row early, or has moved down in a copy, gives another result.
    """
    chance = random.Random(330)
    offset = {"A": 0.004, "B": -0.003, "C": 0.001, "D": 0.006}
    rows = []
    for board, own in offset.items():
        for temperature in TEMPERATURES:
            for load in LOADS:
                weak = load * 0.00022 * max(0, temperature - 25) / 35 if board == "C" else 0
                volts = 3.302 + own - load * 0.00016 - (temperature - 25) * 0.00012 - weak + chance.gauss(0, 0.0015)
                ripple = 6.5 + load * 0.021 + (temperature - 25) * 0.015 + chance.gauss(0, 0.6)
                rows.append((board, temperature, load, round(volts, 3), round(ripple, 1)))
    first, last = (next(row for row in rows if row[:3] == ("C", 60, load)) for load in (200, 500))
    middle = [row for row in rows if row not in (first, last)]
    chance.shuffle(middle)
    for run, row in enumerate([first, *middle, last], start=1):
        yield run, *row


def workbook():
    book = openpyxl.Workbook()
    head = dict(font=Font(name="Calibri", bold=True, color="FFFFFF"), fill=PatternFill("solid", fgColor="2F4858"), alignment=Alignment(horizontal="center", vertical="center", wrap_text=True))
    line = Side(style="thin", color="BFC7CC")
    answer = dict(fill=PatternFill("solid", fgColor="FFF6DD"), border=Border(line, line, line, line))

    def style(cell, **looks):
        for name, value in looks.items():
            setattr(cell, name, value)

    def headings(sheet, row, column, texts):
        for i, text in enumerate(texts):
            style(sheet.cell(row, column + i, text), **head)

    log = book.active
    log.title = "Log"
    headings(log, 1, 1, ["Run", "Board", "Temp °C", "Load mA", "Vout V", "Ripple mV", "Min V", "Result"])
    for row in readings():
        log.append(row)
    for row in log.iter_rows(min_row=2, max_col=8):
        row[1].alignment = Alignment(horizontal="center")
        row[4].number_format, row[5].number_format, row[6].number_format = "0.000", "0.0", "0.00"
        for cell in row[6:]:
            style(cell, **answer)
    log.freeze_panes = "A2"
    log.row_dimensions[1].height = 24
    for column, width in zip("ABCDEFGH", [7, 8, 10, 10, 10, 11, 9, 10]):
        log.column_dimensions[column].width = width

    limits = book.create_sheet("Limits")
    headings(limits, 1, 1, ["Load mA", "Min V"])
    for row in LIMITS.items():
        limits.append(row)
    for (cell,) in limits["B2:B7"]:
        cell.number_format = "0.00"
    limits["D1"] = "The output voltage may not fall below Min V at this load."
    limits["D1"].font = Font(name="Calibri", italic=True, color="5B6B73")

    summary = book.create_sheet("Summary")
    summary["A1"] = "3.3 V regulator: summary of the temperature test"
    summary["A1"].font = Font(name="Calibri", bold=True, size=14)
    headings(summary, 2, 1, ["What", "Value"])
    names = ["Number of readings", "Average output, V", "Lowest output, V", "Highest ripple, mV", "Average output at 60 °C, V", "Readings that fail"]
    for row, (name, look) in enumerate(zip(names, ["0", "0.000", "0.000", "0.0", "0.000", "0"]), start=3):
        summary.cell(row, 1, name)
        style(summary.cell(row, 2), number_format=look, **answer)
    headings(summary, 3, 4, ["Load mA", "Average output, V"])
    for row, load in enumerate(LOADS, start=4):
        summary.cell(row, 4, load)
        style(summary.cell(row, 5), number_format="0.000", **answer)
    for column, width in zip("ABCDE", [30, 12, 4, 11, 19]):
        summary.column_dimensions[column].width = width
    book.properties.creator = "Embedded Arena"
    book.properties.title = "Temperature test of a 3.3 V regulator"
    book.save(OUT / "test-log.xlsx")


def diagram() -> io.BytesIO:
    """The parts of the temperature logger, and what connects them."""
    k = 2
    image = Image.new("RGB", (1180 * k, 420 * k), "white")
    draw = ImageDraw.Draw(image)
    bold, plain = (ImageFont.truetype(SANS.format(kind), size * k) for kind, size in (("-Bold", 21), ("", 17)))

    def box(x, y, title, text, fill="#EEF3F6"):
        draw.rounded_rectangle([x * k, y * k, (x + 260) * k, (y + 100) * k], 12 * k, fill=fill, outline="#2F4858", width=2 * k)
        draw.text(((x + 130) * k, (y + 36) * k), title, font=bold, fill="#16252D", anchor="mm")
        draw.text(((x + 130) * k, (y + 68) * k), text, font=plain, fill="#3D5563", anchor="mm")

    def arrow(points, label, at):
        draw.line([(x * k, y * k) for x, y in points], fill="#2F4858", width=3 * k, joint="curve")
        x, y = points[-1]
        way = 1 if points[-1][0] >= points[-2][0] else -1
        draw.polygon([(x * k, y * k), ((x - 14 * way) * k, (y - 7) * k), ((x - 14 * way) * k, (y + 7) * k)], fill="#2F4858")
        draw.text((at[0] * k, at[1] * k), label, font=plain, fill="#16252D", anchor="mm")

    box(30, 160, "Sensor", "TMP102")
    box(460, 160, "Controller", "Raspberry Pi Pico", "#FFF1CF")
    box(890, 30, "Display", "128 x 64 pixels")
    box(890, 160, "Buzzer", "piezo")
    box(890, 290, "Storage", "flash memory")
    arrow([(290, 210), (460, 210)], "I2C", (375, 192))
    arrow([(720, 185), (800, 185), (800, 80), (890, 80)], "I2C", (840, 62))
    arrow([(720, 210), (890, 210)], "PWM", (846, 194))
    arrow([(720, 235), (800, 235), (800, 340), (890, 340)], "SPI", (840, 322))
    out = io.BytesIO()
    image.save(out, "PNG", optimize=True)
    out.seek(0)
    return out


REQUIREMENTS = {
    "Measuring": [
        "REQ-1: The box shall measure the temperature every 60 seconds.",
        "REQ-2: The error of a measurement shall be at most 0.5 °C between 0 °C and 10 °C.",
    ],
    "Alarm": [
        "REQ-3: The box shall raise the alarm when the temperature is above 8 °C.",
        "REQ-4: The box shall sound the buzzer quickly after the alarm is raised.",
        "REQ-5: The alarm shall go on until someone presses the button.",
    ],
    "Storage": [
        "REQ-6: The box shall keep the measurements of the last 30 days when the power is off.",
        "REQ-7: The box shall take a temperature measurement once a minute.",
    ],
}


def document():
    doc = docx.Document()
    normal = doc.styles["Normal"]
    normal.font.name, normal.font.size = "Calibri", DocPt(11)
    normal.paragraph_format.space_after = DocPt(8)

    def fake(text, size):
        """A heading as people make it who do not know styles: large, bold, and with a number typed before it."""
        run = doc.add_paragraph().add_run(text)
        run.bold, run.font.size = True, DocPt(size)

    fake("Temperature logger: software requirements", 20)
    doc.add_paragraph("Version 0.3, for review")
    fake("1. Introduction", 15)
    fake("1.1 Purpose", 12.5)
    doc.add_paragraph("This document says what the software of the temperature logger has to do. The logger is a small box that travels with vaccines. It measures the temperature, keeps the measurements, and raises an alarm when it gets too warm.")
    fake("1.2 Terms", 12.5)
    doc.add_paragraph("Alarm: the state in which the box warns that the temperature is too high.")
    doc.add_paragraph("Measurement: one temperature with the time at which it was taken.")
    fake("2. System overview", 15)
    doc.add_paragraph("A Raspberry Pi Pico reads the sensor and controls everything else.")
    doc.add_picture(diagram(), width=Cm(15.5))
    doc.add_paragraph("The software runs on the controller. It has no connection to a network.")
    fake("3. Requirements", 15)
    for n, (name, lines) in enumerate(REQUIREMENTS.items(), start=1):
        fake(f"3.{n} {name}", 12.5)
        for line in lines:
            doc.add_paragraph(line)
    fake("4. Interfaces", 15)
    doc.add_paragraph("The controller uses these pins.")
    rows = [("Signal", "Pin", "Direction", "Purpose"), ("SDA, SCL", "GP4, GP5", "both", "I2C to the sensor and the display"), ("BUZZER", "GP15", "out", "PWM to the buzzer"), ("ACK", "GP14", "in", "Button that ends the alarm"), ("SCK, MOSI, MISO, CS", "GP18, GP19, GP16, GP17", "both", "SPI to the flash memory")]
    table = doc.add_table(rows=0, cols=4, style="Light Grid Accent 1")
    for row in rows:
        for cell, text in zip(table.add_row().cells, row):
            cell.text = text
    doc.add_paragraph()
    fake("5. Verification", 15)
    doc.add_paragraph("Each requirement is shown to be met by a test. The test report names the requirement that each test covers.")
    doc.core_properties.author = "Embedded Arena"
    doc.core_properties.title = "Temperature logger: software requirements"
    doc.core_properties.comments = ""
    doc.save(OUT / "requirements.docx")


NOTES = """Requirements
Measure every 60 seconds, error at most 0.5 °C
Alarm above 8 °C, buzzer within 2 seconds
Keep 30 days of measurements without power
Design
Pico reads the sensor over I2C, display on the same bus
Buzzer on PWM, flash memory on SPI
Three tasks: measure, alarm, store. The alarm task has the highest priority
Test results
120 readings of the 3.3 V supply on four boards, -20 to 60 °C, up to 500 mA
Boards A, B and D stay above the limit everywhere
Board C falls below the limit when it is hot and the load is high
Risks
Board C may have a weak solder joint. Not proven yet
Flash memory wears out: 100 000 erase cycles for each sector of 4 KB
The sensor sits close to the regulator and may read too warm
Decisions
Do we build ten more boards before we know what is wrong with board C?
Do we move the sensor away from the regulator? Costs one week
Who signs the requirements?"""


def deck():
    show = pptx.Presentation()
    wide, before = SlideCm(33.867), show.slide_width
    for place in (show.slide_master, *show.slide_layouts):
        for shape in place.placeholders:
            if shape._element.spPr.xfrm is not None:
                shape.left, shape.width = int(shape.left * wide / before), int(shape.width * wide / before)
    show.slide_width = wide
    first = show.slides.add_slide(show.slide_layouts[0])
    first.shapes.title.text = "Temperature logger: design review"
    first.placeholders[1].text = "What we built, what we measured, and what we have to decide"
    raw = show.slides.add_slide(show.slide_layouts[6])
    box = raw.shapes.add_textbox(SlideCm(1), SlideCm(0.8), SlideCm(20), SlideCm(17)).text_frame
    box.word_wrap = True
    for i, line in enumerate(NOTES.split("\n")):
        paragraph = box.paragraphs[0] if i == 0 else box.add_paragraph()
        run = paragraph.add_run()
        run.text, run.font.size = line, Pt(12)
        run.font.bold = " " not in line or line == "Test results"
    raw.shapes.add_picture(diagram(), SlideCm(21.5), SlideCm(6), width=SlideCm(11.5))._element.nvPicPr.cNvPr.set("descr", "")
    show.core_properties.author = "Embedded Arena"
    show.core_properties.title = "Temperature logger: design review"
    show.save(OUT / "design-review.pptx")


OUT.mkdir(parents=True, exist_ok=True)
workbook()
document()
deck()
