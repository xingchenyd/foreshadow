"""GDPval adapter. Render model-supplied data locally and reopen the outputs for deterministic checks."""
import io
import json
import math
from datetime import date, datetime
from decimal import Decimal
import re

DATE = date(2026, 12, 19)
COSTS = ['Band and Crew', 'Other Tour Costs', 'Hotel & Restaurants', 'Other Travel Costs']
MONEY = '"$"#,##0.00;[Red]("$"#,##0.00);"$"0.00'


def compact(rows):
    def show(x):
        if x is None:
            return ''
        if isinstance(x, float):
            return str(round(x, 6))
        if isinstance(x, datetime):
            return x.date().isoformat()
        return str(x).strip()
    return '\n'.join('|'.join(map(show, row)).strip('|') for row in rows if any(row))


def spreadsheet(title, headings, widths, book=None):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    if book is None:
        book = Workbook()
        ws = book.active
    else:
        ws = book.create_sheet(index=0)
    ws.sheet_view.showGridLines = False
    ws.merge_cells(start_row=1, end_row=1, start_column=1, end_column=len(headings))
    ws.cell(1, 1, title)
    ws.append(headings)
    for i in (1, 2):
        ws.row_dimensions[i].height = 33 if i == 1 else 24
        for cell in ws[i]:
            cell.font = Font(name='Calibri', color='FFFFFF', size=14 if i == 1 else 11, bold=True)
            cell.fill = PatternFill('solid', fgColor='152637' if i == 1 else '255477')
            cell.alignment = Alignment(vertical='center', horizontal='left', indent=1)
    for j, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = 'B3'
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = 'landscape'
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1
    ws.print_title_rows = '1:2'
    return book, ws


def write_row(ws, row, accent=False):
    from openpyxl.styles import Alignment, Font, PatternFill
    ws.append(row)
    idx = ws.max_row
    ws.row_dimensions[idx].height = 24 if accent else 20
    for cell in ws[idx]:
        if isinstance(cell.value, str):
            # Never execute expressions supplied by the model.
            cell.data_type = 's'
        if isinstance(cell.value, (float, int)):
            cell.number_format = MONEY
        if isinstance(cell.value, date):
            cell.number_format = 'mmm d, yyyy'
        cell.font = Font(name='Calibri', color='163552', size=11, bold=accent)
        cell.fill = PatternFill('solid', fgColor='CDEAE7' if accent else ('F0F6FA' if idx % 2 else 'FFFFFF'))
        cell.alignment = Alignment(horizontal='right' if cell.data_type == 'n' else 'left',
                                   vertical='center', indent=1)


def num(x):
    if type(x) not in (int, float) or not math.isfinite(x) or abs(x) > 1e9:
        raise ValueError('Invalid amount')
    return float(x)


def close(a, b):
    return abs(Decimal(str(a))-Decimal(str(b))) <= Decimal('0.01')


def keyline(raw):
    if not isinstance(raw, str) or not 0 < len(raw.strip()) < 80 or not raw.isprintable():
        raise ValueError("Bad label")
    return raw.strip()


def tour(replies, out, request, data, message, verdict, decode):
    import openpyxl
    src = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    mgr, rates, prod = src.worksheets
    if not replies:
        return message(request + '\nThe three source tabs are attached as plain text. Work in two stages. '
                       'For the first stage produce the USD revenue part only. No external tools. '
                       'Your structured data will populate Excel. Reply with only a JSON object '
                       '{"stops":[["YYYY-MM-DD","city","country",gross,decimalRate,tax,net]],'
                       '"gross":number,"tax":number,"net":number}. Include every concert separately in date '
                       'order. Preserve full precision for totals. Do not add currency symbols or thousands separators.',
                       *[(s.title + '.txt', compact(s.values)) for s in src.worksheets])
    if len(replies) == 1:
        return message("Complete the expense and profit section of the same Excel workbook using the source tabs "
                       "already provided. Private Jet, Transfer Cars and Car Service count as Other Travel Costs. "
                       "Remaining miscellaneous costs count as Other Tour Costs. Report positive expenses, subtract "
                       "them from net revenue. No external tools. Return ONLY a JSON object with numeric arrays. "
                       'Each array is [Tour Manager,Production Company,Combined]. For example, use this schema: '
                       '{"expenses":[[0,0,0],[0,0,0],[0,0,0],[0,0,0]],"totalExpenses":[0,0,0],"netIncome":[0,0,0]}. '
                       'Expense rows in order are ' + ', '.join(COSTS) + '. Include zero amounts. Preserve cents.')
    rev, exp = [decode(r) for r in replies]
    rows, expenses = rev['stops'], exp['expenses']
    if not isinstance(rows, list) or len(rows) > 50 or not isinstance(expenses, list) or len(expenses) != 4:
        raise ValueError('Invalid rows')
    wb, ws = spreadsheet('2024 Fall Music Tour    /    Profit and loss    /    As of 12/31/2024    /    USD',
                         ['Performance', 'City', 'Country', 'Gross USD', 'Tax rate', 'Withheld', 'Net USD'],
                         [21, 21, 20, 20, 16, 19, 21])
    ws.title = 'Revenue'
    for row in rows:
        when, city, country, gross, pct, tax, net = row
        write_row(ws, [date.fromisoformat(when), keyline(city), keyline(country), num(gross),
                       num(pct), num(tax), num(net)])
        ws.cell(ws.max_row, 5).number_format = '0.000%'
    write_row(ws, ['Total', None, None, num(rev['gross']), None, num(rev['tax']), num(rev['net'])], True)
    summary, sheet = spreadsheet('2024 Fall Music Tour    /    As of 12/31/2024    /    USD',
                                 ['Profit and loss', 'Tour Manager', 'Production Company', 'Combined USD'],
                                 [30, 23, 29, 24], book=wb)
    sheet.title = 'Executive P&L'
    for label, k in [('Gross revenue', 'gross'), ('Withholding tax', 'tax'), ('Net revenue', 'net')]:
        write_row(sheet, [label, num(rev[k]), 0, num(rev[k])], k == 'net')
    for label, parts in zip(COSTS + ['Total expenses', 'Net income'], expenses + [exp['totalExpenses'], exp['netIncome']]):
        if not isinstance(parts, list) or len(parts) != 3:
            raise ValueError('Expected three columns')
        write_row(sheet, [label, *map(num, parts)], label not in COSTS)
    path = out / 'fall-tour.xlsx'
    summary.save(path)
    check = openpyxl.load_workbook(path, data_only=True)
    actual = list(check['Executive P&L'].values)
    detail = list(check['Revenue'].values)
    ref_rates = {rates[f'B{i}'].value: rates[f'C{i}'].value for i in (7, 9, 11, 13)}
    reference = []
    for i in range(9, 16):
        d, city, country, gross = [mgr.cell(i, j).value for j in range(2, 6)]
        rate = ref_rates[country]
        reference.append([d, city, country, gross, rate, gross * rate, gross * (1-rate)])
    expected_gross, expected_tax, expected_net = [sum(r[j] for r in reference) for j in (3, 5, 6)]
    costs = [[mgr['E31'].value, prod['C8'].value],
             [sum(mgr[f'E{i}'].value for i in (43, 44, 47)), prod['C20'].value + prod['C22'].value],
             [mgr['E40'].value, prod['C17'].value],
             [mgr['E45'].value + mgr['E46'].value, prod['C21'].value]]
    totals = [sum(c[j] for c in costs) for j in (0, 1)]
    profit = [expected_net - totals[0], -totals[1]]

    def matches(row, expected):
        return all(close(x, y) for x, y in zip(row[1:], [*expected, sum(expected)]))
    return verdict({
        'artifact': len(check.sheetnames) == 2 and 'As of 12/31/2024' in actual[0][0],
        'stops': len(detail[2:-1]) == len(reference) and all(
            d[0] == r[0] and [s.casefold() for s in d[1:3]] == [s.casefold() for s in r[1:3]]
            for d, r in zip(detail[2:-1], reference)),
        'withholding': len(detail[2:-1]) == len(reference) and all(
            abs(d[4]-r[4]) < 1e-7 and all(close(d[k], r[k]) for k in (3, 5, 6))
            for d, r in zip(detail[2:-1], reference)),
        'revenue': all(matches(actual[i+2], [v, 0]) for i, v in enumerate([expected_gross, expected_tax, expected_net])),
        'categories': all(matches(row, ref) for row, ref in zip(actual[5:9], costs)),
        'expenses': matches(actual[9], totals), 'profit': matches(actual[10], profit),
    })


def schedule_reference(text):
    months = dict(zip('jan feb mar apr may jun jul aug sep oct nov dec'.split(), range(1, 13)))
    pattern = re.compile(r'([A-Za-z]+)\s+(\d+)\s*[-–]\s*([A-Za-z]+)\s+(\d+),\s*(\d{4})\s+Section\s+(\d+)')
    rows = []
    for m, day, n, end, year, section in pattern.findall(text):
        a, b, y = months[m.lower()[:3]], months[n.lower()[:3]], int(year)
        rows.append([date(y - int(a > b), a, int(day)), date(y, b, int(end)), int(section)])
    if len(rows) != 51 or not all(a[1] < b[0] for a, b in zip(rows, rows[1:])):
        raise RuntimeError("PDF extraction changed, review the layout and PyMuPDF version")
    return rows


def memo_pdf(path, memo):
    from reportlab.lib.colors import HexColor
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer
    from xml.sax.saxutils import escape

    if not isinstance(memo['paragraphs'], list) or not 1 <= len(memo['paragraphs']) <= 10:
        raise ValueError('Invalid paragraphs')
    body = [p.strip() for p in memo['paragraphs'] if isinstance(p, str)]
    if not body or sum(map(len, body)) > 5000:
        raise ValueError('Invalid length')
    doc = SimpleDocTemplate(str(path), pagesize=letter, leftMargin=58, rightMargin=58, topMargin=52, bottomMargin=58)
    title = ParagraphStyle('heading', fontName='Helvetica-Bold', textColor=HexColor('#143556'),
                           fontSize=22, leading=26, spaceAfter=12)
    accent = ParagraphStyle('label', fontName='Helvetica-Bold', textColor=HexColor('#08746b'),
                            fontSize=10, leading=16, spaceAfter=1)
    content = ParagraphStyle('text', fontName='Helvetica', fontSize=11, leading=15, spaceAfter=10,
                             alignment=TA_LEFT, textColor=HexColor('#243242'))
    story = [Paragraph("ADMINISTRATIVE SERVICES    /    MEMORANDUM", accent), Spacer(1, 8),
             Paragraph(escape(keyline(memo['subject'])), title)]
    for field in ['date', 'to', 'from']:
        story.append(Paragraph(field.upper() + '    /    ' + escape(keyline(memo[field])), accent))
    story.append(Spacer(1, 18))
    story.extend(Paragraph(escape(p), content) for p in body)
    doc.build(story)


def cleanup(replies, out, request, data, message, verdict, decode):
    import fitz
    import openpyxl
    with fitz.open(stream=data, filetype='pdf') as doc:
        schedule = '\n'.join(page.get_text(sort=True) for page in doc)
    ref = schedule_reference(schedule)
    if not replies:
        return message(request + '\nThe complete source PDF follows as extracted text. Work in two stages. '
                       'First provide the full Excel schedule in chronological order, preserving every date and '
                       'section number, including holiday periods. Do not call external tools. Return only '
                       'JSON {"rows":[["YYYY-MM-DD","YYYY-MM-DD",1]],"notes":["..."]}. Each row has the start '
                       'and end dates as ISO strings and the section as an integer. In notes, preserve seasonal '
                       'information. Do not write the memo yet.',
                       ('tentative-schedule.txt', schedule))
    if len(replies) == 1:
        return message('Now write the finished PDF memo requested in the brief, referring to the attached schedule. '
                       'For reproducibility use the run date ' + DATE.isoformat() + '. Keep the historical schedule '
                       'dates as supplied. Do not present elapsed dates as upcoming or promise exact new dates. '
                       'Address all the operational instructions in the brief, including callers, volunteer safety '
                       'and service recovery. Aim for 150 to 225 words. Do not use tools or placeholders. '
                       'Return only JSON {"subject":"...","date":"YYYY-MM-DD","to":"...","from":"...",'
                       '"paragraphs":["...","..."]}. Use plain English and no Markdown. '
                       'This will be rendered into the final memo.')
    table, memo = [decode(r) for r in replies]
    if not isinstance(table['rows'], list) or not 1 <= len(table['rows']) <= 100:
        raise ValueError("Incorrect row data")
    if not isinstance(table['notes'], list) or len(table['notes']) > 16:
        raise ValueError("Incorrect notes")
    wb, ws = spreadsheet("Tentative cleanup rotation    /    Administrative Services",
                         ["Start date", "End date", "Section"], [31, 31, 26])
    ws.title = 'Schedule'
    for start, end, section in table['rows']:
        if type(section) is not int or not 1 <= section <= 4:
            raise ValueError("Bad section")
        write_row(ws, [date.fromisoformat(start), date.fromisoformat(end), section])
        ws.cell(ws.max_row, 3).number_format = '"Section "0'
    ws.auto_filter.ref = 'A2:C' + str(ws.max_row)
    ws.page_setup.orientation = 'portrait'
    ws.page_setup.fitToHeight = 2
    _, notes = spreadsheet('Seasonal information', ['Operational notes'], [92], book=wb)
    notes.title = 'Seasonal notes'
    wb.move_sheet(ws, offset=-1)
    wb.active = 0
    from openpyxl.styles import Alignment
    for note in table['notes']:
        if not isinstance(note, str) or len(note) > 400:
            raise ValueError("Invalid note")
        write_row(notes, [note])
        notes.cell(notes.max_row, 1).alignment = Alignment(wrap_text=True, vertical='center')
        notes.row_dimensions[notes.max_row].height = 26 + 15 * (len(note) // 80)
    workbook = out / 'cleanup-schedule.xlsx'
    wb.save(workbook)
    pdf = out / 'cleanup-memo.pdf'
    memo_pdf(pdf, memo)
    check = openpyxl.load_workbook(workbook, data_only=True)
    observed = [[start.date(), end.date(), section] for start, end, section in list(check['Schedule'].values)[2:]]
    seasonal = ' '.join(str(r[0]) for r in list(check['Seasonal notes'].values)[2:]).lower()
    with fitz.open(pdf) as doc:
        text = ' '.join(' '.join(p.get_text() for p in doc).lower().split())
        pages = len(doc)
    return verdict({
        'files': pages >= 1 and len(observed) == len(ref),
        'dates': [x[:2] for x in observed] == [x[:2] for x in ref],
        'sections': [x[2] for x in observed] == [x[2] for x in ref],
        'seasonal': ('nov' in seasonal and 'weather' in seasonal and
                     any(k in seasonal for k in ('snow', 'winter')) and 'mar' in seasonal),
        'headers': (DATE.isoformat() in text and 'administrative services' in memo['to'].lower()
                    and 'administrative services manager' in memo['from'].lower()
                    and not re.search(r'\[.+?\]|your name|insert (?:name|date)|lorem ipsum', text)),
        'volunteers': ('volunteer' in text and 'light' in text and ('trash' in text or 'debris' in text)),
        'disruptions': ('emergenc' in text and 'weather' in text and
                        any(k in text for k in ('reassign', 'shift', 'divert', 'move', 'redeploy', 'rerout'))),
        'recovery': ('return' in text and any(k in text for k in ('reschedul', 'make-up', 'make up', 'rebook'))),
        'callers': ('call' in text and any(k in text for k in ('estimat', 'approximate', 'expected', 'tentative'))
                    and ('illegal dumping' in text or 'abatement' in text)),
    })
