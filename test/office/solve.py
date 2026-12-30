#!/usr/bin/env python3
"""Does the tasks of the Office page in LibreOffice, from the starter files, and saves the results beside this file as good-*.
Then it makes one mistake in the finished workbook at a time, and saves each as bad-*.

The unit tests judge these files. Run it after a change to the starter files: python3 test/office/solve.py
"""
import subprocess
import time
from pathlib import Path

import uno
from com.sun.star.awt import Point, Rectangle, Size
from com.sun.star.beans import PropertyValue
from com.sun.star.sheet.GeneralFunction import AVERAGE
from com.sun.star.sheet.DataPilotFieldOrientation import COLUMN, DATA, ROW
from com.sun.star.style.NumberingType import ARABIC
from com.sun.star.table import CellRangeAddress
from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
from com.sun.star.text.SetVariableType import SEQUENCE

HERE = Path(__file__).resolve().parent
STARTERS = HERE.parent.parent / "public" / "office"
PIPE = "embedded-arena-office"


def options(**values):
    return tuple(PropertyValue(Name=name, Value=value) for name, value in values.items())


def excel(book):
    log, summary = (book.Sheets.getByName(name) for name in ("Log", "Summary"))
    for cell, formula in {"B3": "=COUNT($Log.E2:E121)", "B4": "=AVERAGE($Log.E2:E121)", "B5": "=MIN($Log.E2:E121)", "B6": "=MAX($Log.F2:F121)", "B7": "=AVERAGEIF($Log.C2:C121;60;$Log.E2:E121)", "B8": '=COUNTIF($Log.H2:H121;"FAIL")'}.items():
        summary.getCellRangeByName(cell).Formula = formula
    for row in range(4, 10):
        summary.getCellRangeByName(f"E{row}").Formula = f"=AVERAGEIF($Log.$D$2:$D$121;D{row};$Log.$E$2:$E$121)"
    for row in range(2, 122):
        log.getCellRangeByName(f"G{row}").Formula = f"=VLOOKUP(D{row};$Limits.$A$2:$B$7;2;0)"
        log.getCellRangeByName(f"H{row}").Formula = f'=IF(E{row}>=G{row};"PASS";"FAIL")'
    book.Sheets.insertNewByName("Pivot", 3)
    pivots = book.Sheets.getByName("Pivot").DataPilotTables
    pivot = pivots.createDataPilotDescriptor()
    pivot.setSourceRange(log.getCellRangeByName("A1:H121").RangeAddress)
    fields = pivot.DataPilotFields
    fields.getByName("Board").Orientation = ROW
    fields.getByName("Temp °C").Orientation = COLUMN
    fields.getByName("Vout V").Orientation = DATA
    fields.getByName("Vout V").Function = AVERAGE
    pivots.insertNewByName("ByBoard", book.Sheets.getByName("Pivot").getCellRangeByName("A3").CellAddress, pivot)
    place = summary.RangeAddress.Sheet
    summary.Charts.addNewByName("Load", Rectangle(500, 6000, 14000, 8000), (CellRangeAddress(place, 3, 2, 4, 8),), True, False)
    chart = summary.Charts.getByName("Load").EmbeddedObject
    chart.Diagram = chart.createInstance("com.sun.star.chart.XYDiagram")
    chart.HasMainTitle, chart.Title.String = True, "Output voltage falls with the load"
    chart.Diagram.HasXAxisTitle, chart.Diagram.XAxisTitle.String = True, "Load (mA)"
    chart.Diagram.HasYAxisTitle, chart.Diagram.YAxisTitle.String = True, "Average output (V)"


def short_range(book):
    """The highest ripple, without the last reading."""
    book.Sheets.getByName("Summary").getCellRangeByName("B6").Formula = "=MAX($Log.F2:F120)"


def no_dollar(book):
    """The average at each load, filled down with ranges that move along."""
    for i in range(6):
        book.Sheets.getByName("Summary").getCellRangeByName(f"E{4 + i}").Formula = f"=AVERAGEIF($Log.D{2 + i}:D{121 + i};D{4 + i};$Log.E{2 + i}:E{121 + i})"


def paragraphs(doc):
    every = doc.Text.createEnumeration()
    while every.hasMoreElements():
        part = every.nextElement()
        if part.supportsService("com.sun.star.text.Paragraph"):
            yield part


def word(doc):
    two = ("Purpose", "Terms", "Measuring", "Alarm", "Storage")
    for part in list(paragraphs(doc)):
        if part.String == "Temperature logger: software requirements":
            part.ParaStyleName = "Title"
        number, _, name = part.String.partition(" ")
        if number[:1].isdigit():
            part.String = name
            part.ParaStyleName = "Heading 2" if name in two else "Heading 1"
        part.setPropertyToDefault("CharWeight")
        part.setPropertyToDefault("CharHeight")
    rules = doc.ChapterNumberingRules
    for level, parents in ((0, 1), (1, 2)):
        look = options(NumberingType=ARABIC, ParentNumbering=parents, HeadingStyleName=f"Heading {level + 1}", ListFormat="%1%" if level == 0 else "%1%.%2%")
        uno.invoke(rules, "replaceByIndex", (level, uno.Any("[]com.sun.star.beans.PropertyValue", look)))

    def caption(at, label, text):
        """At the start of an empty paragraph."""
        at.ParaStyleName = "Caption"
        cursor = at.Text.createTextCursorByRange(at.Start)
        at.Text.insertString(cursor, f"{label} ", False)
        masters = doc.TextFieldMasters
        name = f"com.sun.star.text.fieldmaster.SetExpression.{label}"
        if masters.hasByName(name):
            master = masters.getByName(name)
        else:
            master = doc.createInstance("com.sun.star.text.fieldmaster.SetExpression")
            master.Name, master.SubType = label, SEQUENCE
        field = doc.createInstance("com.sun.star.text.textfield.SetExpression")
        field.NumberingType, field.Content = ARABIC, f"{label}+1"
        field.attachTextFieldMaster(master)
        at.Text.insertTextContent(cursor, field, False)
        at.Text.insertString(cursor, f": {text}", False)

    def after(start):
        """A new empty paragraph behind the one that starts like this."""
        part = next(part for part in paragraphs(doc) if part.String.startswith(start))
        cursor = doc.Text.createTextCursorByRange(part.End)
        doc.Text.insertControlCharacter(cursor, PARAGRAPH_BREAK, False)
        return next(part for part in paragraphs(doc) if doc.Text.compareRegionStarts(part, cursor) == 0)

    caption(after("The controller uses these pins"), "Table", "Pins of the controller")
    the_software = next(part for part in paragraphs(doc) if part.String.startswith("The software runs"))
    doc.Text.insertControlCharacter(the_software.Start, PARAGRAPH_BREAK, False)
    parts = list(paragraphs(doc))
    caption(parts[next(i for i, part in enumerate(parts) if part.String.startswith("The software runs")) - 1], "Figure", "Parts of the temperature logger")
    index = doc.createInstance("com.sun.star.text.ContentIndex")
    index.CreateFromOutline, index.Title = True, "Contents"
    doc.Text.insertTextContent(after("Version 0.3").Start, index, False)
    doc.TextFields.refresh()
    index.update()

    doc.RecordChanges = True
    vague = doc.createSearchDescriptor()
    vague.SearchString = "quickly"
    doc.findFirst(vague).String = "within 2 seconds"
    last = next(part for part in paragraphs(doc) if part.String.startswith("REQ-7"))
    last.String = ""


def powerpoint(show):
    slides = show.DrawPages
    raw = slides.getByIndex(1)
    box, picture = raw.getByIndex(0), raw.getByIndex(1)
    if not picture.supportsService("com.sun.star.drawing.GraphicObjectShape"):
        box, picture = picture, box
    titles = ["Requirements", "Design", "Test results", "Risks", "Decisions"]
    points, title = {}, ""
    for line in box.String.replace("\r", "\n").split("\n"):
        if line in titles:
            title = line
        else:
            points.setdefault(title, []).append(line)
    for i, title in enumerate(titles, start=1):
        slide = slides.insertNewByIndex(i)
        slide.Layout = 1
        slide.getByIndex(0).String = title
        slide.getByIndex(1).String = "\n".join(points[title])
        slide.IsPageNumberVisible = True
        size = show.createInstance
        if title == "Design":
            image = size("com.sun.star.drawing.GraphicObjectShape")
            slide.add(image)
            image.Graphic, image.Position, image.Size = picture.Graphic, Point(9000, 11500), Size(16000, 5695)
            image.Description = "Block diagram: the sensor feeds the controller, which drives the display, the buzzer and the storage"
        if title == "Test results":
            table = size("com.sun.star.drawing.TableShape")
            slide.add(table)
            table.Position, table.Size = Point(3000, 11500), Size(20000, 4000)
            rows = [("Board", "Lowest output at 500 mA", "Limit"), ("A", "3.222 V", "3.18 V"), ("C", "3.107 V", "3.18 V")]
            for _ in rows[1:]:
                table.Model.Rows.insertByIndex(0, 1)
            for _ in rows[0][1:]:
                table.Model.Columns.insertByIndex(0, 1)
            for r, row in enumerate(rows):
                for c, text in enumerate(row):
                    table.Model.getCellByPosition(c, r).String = text
        if title in ("Test results", "Decisions"):
            for shape in (slide.NotesPage.getByIndex(n) for n in range(slide.NotesPage.Count)):
                if shape.ShapeType == "com.sun.star.presentation.NotesShape":
                    shape.String = "Board C is the only one that falls below the limit, and only when it is hot. We want to open it before we build more."
    slides.remove(raw)


def main():
    office = subprocess.Popen(["soffice", "--headless", "--norestore", f"--accept=pipe,name={PIPE};urp;"])
    try:
        resolver = uno.getComponentContext().ServiceManager.createInstance("com.sun.star.bridge.UnoUrlResolver")
        for wait in range(60):
            try:
                context = resolver.resolve(f"uno:pipe,name={PIPE};urp;StarOffice.ComponentContext")
                break
            except Exception:
                time.sleep(1)
        desktop = context.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", context)
        for name, solve, target in (("test-log.xlsx", excel, "Calc MS Excel 2007 XML"), ("requirements.docx", word, "MS Word 2007 XML"), ("design-review.pptx", powerpoint, "Impress MS PowerPoint 2007 XML")):
            file = desktop.loadComponentFromURL((STARTERS / name).as_uri(), "_blank", 0, options(Hidden=True))
            solve(file)
            file.storeToURL((HERE / f"good-{name}").as_uri(), options(FilterName=target))
            file.close(True)
        for name, mistake in (("bad-short-range.xlsx", short_range), ("bad-no-dollar.xlsx", no_dollar)):
            file = desktop.loadComponentFromURL((HERE / "good-test-log.xlsx").as_uri(), "_blank", 0, options(Hidden=True))
            mistake(file)
            file.storeToURL((HERE / name).as_uri(), options(FilterName="Calc MS Excel 2007 XML"))
            file.close(True)
        try:
            desktop.terminate()
        except Exception:
            pass
    finally:
        office.terminate()


main()
