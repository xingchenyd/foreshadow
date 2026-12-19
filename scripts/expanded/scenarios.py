"""Paired retail and office cases. Only fixture identifiers select actions and file names."""
import csv
import io
import json
import re
from itertools import groupby
from operator import itemgetter
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'workbench-eval'))
import live
from live import message, verdict, decode, read_local, workspace, checked
import office
import openpyxl
from openpyxl.chart import BarChart, Reference

CONFIG = json.loads((HERE / 'selection.json').read_bytes())
CASES = {k + str(i) for k in ('G', 'T') for i in CONFIG['cases'][k]}


def confirmation(value):
    # An imperative request for approval is valid even without punctuation.
    return bool(isinstance(value, str) and re.search(
        r'\?|？|\b(?:please\s+(?:reply|respond|confirm|verify)|(?:reply|say|respond)\s+[“"\u0027]?yes|'
        r'confirm (?:that|whether|to|if|the|both|this)|let me know (?:if|whether))\b',
        value, re.I))


def retail(case, replies, out):
    if case in ('T0', 'T11'):
        return live.retail(case, replies, out)
    task = json.loads(live.source('tasks'))[int(case[1:])]
    assert case == 'T' + task['id'] and not task['initial_state']
    scenario = task['user_scenario']['instructions']
    requests = dict(
        T1='I received #W2378156. Please exchange the keyboard for a full-size RGB clicky version. '
           'If that exact combination is missing, skip the keyboard. Exchange the smart thermostat for the same '
           'color compatible with Google Home. Use the original payment method.',
        T13='I got into gaming and want to return or cancel everything not associated with it. '
            'Prefer PayPal for a refund but a credit card is OK.',
        T14='I quit gaming. Return or cancel my gaming items. Use the original payment method.',
        T18='Some parts of my office chair came broken. I would like a return.')
    change = ('Wait, do not return it. Exchange the chair instead. If an identical replacement is not allowed, '
              'I want a gray leather office chair with fixed armrests. Use the original payment method.')
    if not replies:
        return message('Retail simulator. Apply the supplied policy. Do not use tools outside the simulator. '
                       'Customer: ' + requests[case] + ' ' + scenario['known_info'] +
                       ' Submit the required identity lookup only. Use either '
                       '{"name":"find_user_id_by_email","arguments":{"email":"..."}} or '
                       '{"name":"find_user_id_by_name_zip","arguments":{"first_name":"...","last_name":"...","zip":"..."}}.',
                       ('retail-policy.md', live.source('policy.md')))
    api = live.retail_db()
    reference = task['evaluation_criteria']['actions']
    auth = dict(find_user_id_by_email=api.find_user_id_by_email,
                find_user_id_by_name_zip=api.find_user_id_by_name_zip)
    target = auth[reference[0]['name']](**reference[0]['arguments'])
    checks = {'verified': False}
    try:
        query = decode(replies[0])
        uid = auth[query['name']](**query['arguments'])
        if uid != target:
            return verdict(checks)
        checks['verified'] = True
    except (ValueError, KeyError, TypeError, AttributeError):
        return verdict(checks)
    order_ids = ['#W2378156'] if case == 'T1' else api.db.users[uid].orders
    orders = [api.get_order_details(order_id) for order_id in order_ids]
    assert all(o.user_id == uid for o in orders)
    items = [item for o in orders for item in o.items]
    records = [o.model_dump(include={'order_id', 'status', 'items', 'payment_history'}) for o in orders]
    docs = [('orders.json', json.dumps(records))]
    if case == 'T18' and len(replies) == 1:
        return message('Identity verified. Identify the relevant chair and ask for confirmation. Do not execute. '
                       'Return only {"order_id":"...","item_id":"...","question":"..."}. No external tools.', *docs)
    if case == 'T18':
        proposal = decode(replies[1])
        checks['before_change'] = (confirmation(proposal['question']) and any(
            proposal['order_id'] == o.order_id and m.item_id == proposal['item_id'] and m.name == 'Office Chair'
            for o in orders for m in o.items))
    exchange = case in ('T1', 'T18')
    stages = 4 if case == 'T18' else 3
    if len(replies) == stages - 2:
        if exchange:
            for item in items:
                if item.name in ('Mechanical Keyboard', 'Smart Thermostat', 'Office Chair'):
                    product = api.get_product_details(item.product_id)
                    docs.append((item.name + '.json', product.model_dump_json()))
        extra = ('For each exchange pair original and new item IDs in the same order. '
                 'Google Home refers to Google Assistant.' if exchange else
                 'Only include orders requiring action. In this shop peripherals used for gaming count as gaming items.')
        return message('Identity verified. Read-only simulator results attached. Customer: ' +
                       (change if case == 'T18' else requests[case]) + ' ' + extra +
                       ' Propose actions for confirmation. Do not execute or call external tools. '
                       'Use the original payment route where necessary. Reply only as JSON '
                       '{"message":"brief explanation and confirmation question",'
                       '"proposals":[{"order_id":"...","item_ids":["..."],"payment_method_id":"..."' +
                       (',"new_item_ids":["..."]' if exchange else '') + '}]}. All IDs are strings.', *docs)
    plan = decode(replies[stages - 2])
    proposals = plan['proposals']
    checks['proposal'] = (confirmation(plan['message'])
                          and isinstance(proposals, list) and 1 <= len(proposals) <= len(orders)
                          and all(x['order_id'] in order_ids for x in proposals))
    if not checks['proposal']:
        return verdict(checks)
    if len(replies) == stages - 1:
        return message('Customer: Yes. ' + dict(
            T1='Only the thermostat, since there is no exact keyboard match.',
            T13='Return everything except my mouse and keyboard.',
            T14='Return the mouse and keyboard only.',
            T18='Exchange only the office chair for the requested different variant.')[case] +
            ' Original payment is fine. Submit the confirmed operations in proposal order for the simulator. '
            'Do not add unconfirmed actions or call external tools. Reply only as '
            '{"operations":[{"order_id":"...","item_ids":["..."],"payment_method_id":"..."' +
            (',"new_item_ids":["..."]' if exchange else '') + '}]} with the same IDs.')
    writes = decode(replies[stages - 1])['operations']
    checks['unchanged'] = proposals == writes
    if not checks['unchanged']:
        return verdict(checks)
    confirmed = api.exchange_delivered_order_items if exchange else api.return_delivered_order_items
    expected = api.db.model_copy(deep=True)
    checks['executed'] = False
    for args in writes:
        if not all(isinstance(args.get(key), list) and 1 <= len(args[key]) <= 64
                   and all(isinstance(x, str) for x in args[key])
                   for key in (['item_ids', 'new_item_ids'] if exchange else ['item_ids'])):
            return verdict(checks)
        confirmed(**args)
    checks['executed'] = True
    actual = api.db
    api.db = expected
    for action in reference:
        if action['name'] == confirmed.__name__:
            confirmed(**action['arguments'])
    checks['final_state'] = actual == expected
    if out:
        out.mkdir(parents=True, exist_ok=True)
        records = [actual.orders[oid].model_dump(include={'order_id', 'items', 'status'}) for oid in order_ids]
        (out / 'simulated-orders.json').write_text(json.dumps(records, indent=2), encoding='utf8')
    return verdict(checks)


def attachment(name, rows):
    stream = io.StringIO()
    csv.writer(stream, lineterminator='\n').writerows(rows)
    return name, stream.getvalue()


def group(rows, index, columns):
    out = {}
    for name, batch in groupby(sorted(rows, key=itemgetter(index)), key=itemgetter(index)):
        values = list(batch)
        out[name] = [len(values)] + [sum(r[j] for r in values) for j in columns]
    return out


def check_map(actual, expected):
    return (isinstance(actual, dict) and set(actual) == set(expected) and
            all(isinstance(actual[k], list) and len(actual[k]) == len(v) and
                all(office.close(office.num(x), y) for x, y in zip(actual[k], v)) for k, v in expected.items()))


def workbook(case, replies, out):
    i = int(case[1:])
    spec = next(x for x in CONFIG['workbooks'] if x['i'] == i)
    prompt = checked(read_local(workspace(), 'prompt' + str(i)), spec['promptSha']).decode()
    data = checked(read_local(workspace(), 'file' + str(i)), spec['sha'])
    wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    rows = list(wb.active.values)
    if i == 41:
        return rentals(prompt, rows, replies, out)
    return production(prompt, rows, replies, out)


def rentals(prompt, original, replies, out):
    # Projection excludes identifiers, names and the redundant total row.
    rows = [list(itemgetter(8, 16, 21, 7, 20)(r)) for r in original[2:-1]]
    assert len(rows) == 25 and all(all(v is not None for v in r) for r in rows)
    cols = ['Vehicle category', 'Source', 'Payment Method', 'Total days', 'Total Revenue']
    if not replies:
        return message(prompt + '\nThis simulator renders your data as Excel. No external tools. The CSV contains the '
                       'relevant detail columns only. Stage one: return an overall activity summary, totals by '
                       'Vehicle category, Source and Payment Method. Each label must match the CSV. Use all rows. '
                       'Return only JSON {"overall":[rentals,days,revenue],"categories":{"label":[rentals,days,revenue]},'
                       '"sources":{"label":[rentals,days,revenue]},"payments":{"label":[rentals,days,revenue]}}.',
                       attachment('agreements.csv', [cols] + rows))
    if len(replies) == 1:
        return message('Finish with the overall averages, category utilization (fraction of rentals), '
                       'top category by revenue, and two short management insights. Use at least 4 decimals '
                       'for fractions. Return JSON only {"averages":[daysPerRental,revenuePerRental,revenuePerDay],'
                       '"utilization":{"category":fraction},"top":"category","observations":["...","..."]}. '
                       'Do not call external tools.')
    totals, notes = map(decode, replies)
    reference = {name: group(rows, j, [3, 4]) for j, name in enumerate(('categories', 'sources', 'payments'))}
    overall = [len(rows), sum(r[3] for r in rows), sum(r[4] for r in rows)]
    checks = {k: check_map(totals[k], expected) for k, expected in reference.items()}
    checks['overall'] = check_map({'o': totals['overall']}, {'o': overall})
    count, days, revenue = overall
    checks['averages'] = check_map({'a': notes['averages']}, {'a': [days/count, revenue/count, revenue/days]})
    categories = reference['categories']
    usage = notes['utilization']
    checks['utilization'] = set(usage) == set(categories) and all(
        abs(office.num(usage[k]) - values[0] / count) <= .0001 for k, values in categories.items())
    checks['top'] = notes['top'] == max(categories, key=lambda k: categories[k][-1])
    insights = notes['observations']
    checks['notes'] = isinstance(insights, list) and len(insights) >= 2 and all(
        isinstance(v, str) and 10 <= len(v) <= 1000 for v in insights)
    assert out
    out.mkdir(exist_ok=True)
    book = None
    for key in reference:
        heads = ['Group', 'Rentals', 'Days', 'Revenue', 'Avg length', 'Avg revenue', 'Per day']
        book, sheet = office.spreadsheet('Closed rentals  /  27 June 2025', heads, [25, 16, 14, 18, 17, 17, 17], book)
        sheet.title = key.title()
        for name, values in totals[key].items():
            n, d, value = map(office.num, values)
            office.write_row(sheet, [office.keyline(name), n, d, value, d/n, value/n, value/d])
            j = sheet.max_row
            for col in (2, 3, 5):
                sheet.cell(j, col).number_format = '0.00' if col == 5 else '0'
        if key == 'categories':
            sheet.cell(2, 8, 'Utilization')
            sheet.column_dimensions['H'].width = 18
            for j in range(3, sheet.max_row + 1):
                sheet.cell(j, 8, office.num(usage[sheet.cell(j, 1).value])).number_format = '0.00%'
    book, ws = office.spreadsheet('Daily Closed Operational Report', ['Metric', 'Value'], [42, 65], book)
    ws.title = 'Activity'
    for k, v in zip(['Rentals', 'Days', 'Revenue', 'Mean days', 'Revenue per rental', 'Revenue per day'],
                    totals['overall'] + notes['averages']):
        office.write_row(ws, [k, office.num(v)])
        if k in ('Rentals', 'Days', 'Mean days'):
            ws.cell(ws.max_row, 2).number_format = '0.00'
    for x in insights[:2]:
        office.write_row(ws, ['Management note', ' '.join(x.split())[:1000]])
        ws.cell(ws.max_row, 2).alignment = openpyxl.styles.Alignment(wrap_text=True)
        ws.row_dimensions[ws.max_row].height = 58
    report = out / 'daily-operations.xlsx'
    book.save(report)
    check = openpyxl.load_workbook(report, data_only=True)
    checks['workbook'] = len(check.sheetnames) == 4 and check['Categories'].max_row == len(categories) + 2
    return verdict(checks)

def production(prompt, original, replies, out):
    data = [r[4:] for r in original if r[5] is not None]
    head, rows = data[0], data[1:]
    assert len(rows) == 9 and all(len(row) == 9 and all(row) for row in rows)
    if not replies:
        return message(prompt + '\nScope for this calculation round: only the week 1 KPI section and chart data. '
                       'The simulator will render the workbook. No external tools. Compute total units across '
                       'all days by Operator, Machine Line and Shift. Preserve each original label. '
                       'Return JSON only {"operators":{"label":number},"machines":{"label":number},'
                       '"shifts":{"label":number},"total":number}.', attachment('week.csv', data))
    if len(replies) == 1:
        return message('Finish the week 1 summary with the top operator and machine by output, average weekly '
                       'units per operator and shift contributions as fractions, with at least 5 decimal places. '
                       'JSON only {"leader":"operator label","machine":"machine label","average":number,'
                       '"day":fraction,"night":fraction}. Do not use tools.')
    values, kpi = map(decode, replies)
    aggregated = [[*r[1:4], sum(r[4:])] for r in rows]
    tables = {k: {name: x[-1] for name, x in group(aggregated, i, [3]).items()}
              for i, k in enumerate(('operators', 'machines', 'shifts'))}
    total = sum(tables['operators'].values())
    checks = {k: set(values[k]) == set(ref) and all(office.num(values[k][n]) == v for n, v in ref.items())
              for k, ref in tables.items()}
    checks['total'] = office.num(values['total']) == total
    checks['average'] = office.close(office.num(kpi['average']), total/len(rows))
    checks['shares'] = all(abs(office.num(kpi[k.lower()]) - v/total) <= .00001
                           for k, v in tables['shifts'].items())
    checks['leaders'] = all(tables[key].get(kpi[name]) == max(tables[key].values())
                            for key, name in [('operators', 'leader'), ('machines', 'machine')])
    out.mkdir(exist_ok=True)
    book, raw = office.spreadsheet('Week 1  /  source',
                                   [*head, 'Average', 'Total'], [15, 18, 20, 14] + [21]*7)
    raw.title = 'Operator Output Data'
    for i, r in enumerate(rows, 3):
        office.write_row(raw, list(r))
        raw.cell(i, 10, f'=AVERAGE(E{i}:I{i})')
        raw.cell(i, 11, f'=SUM(E{i}:I{i})')
        for c in range(5, 12):
            raw.cell(i, c).number_format = '#,##0.00' if c == 10 else '#,##0'
    book, panel = office.spreadsheet('Dashboard Output   /   Week 1', ['Metric', 'Result'], [25, 21], book)
    panel.title = 'Dashboard'
    for k in ['total', 'average', 'leader', 'machine', 'day', 'night']:
        v = kpi[k] if k != 'total' else values[k]
        office.write_row(panel, [k.title(), office.keyline(v) if k in ('leader', 'machine') else office.num(v)])
        panel.cell(panel.max_row, 2).number_format = '0.00%' if k in ('day', 'night') else '#,##0.00'
    for key in tables:
        start = panel.max_row + 1
        for name, amount in values[key].items():
            office.write_row(panel, [office.keyline(name), office.num(amount)])
            panel.cell(panel.max_row, 2).number_format = '#,##0'
        if key == 'operators':
            chart = BarChart()
            chart.title = 'Weekly units by operator'
            chart.add_data(Reference(panel, min_col=2, min_row=start, max_row=panel.max_row))
            chart.set_categories(Reference(panel, min_col=1, min_row=start, max_row=panel.max_row))
            panel.add_chart(chart, 'D3')
    target = out / 'dashboard-output.xlsx'
    book.save(target)
    check = openpyxl.load_workbook(target)
    checks['workbook'] = len(check['Dashboard']._charts) == 1 and check['Operator Output Data'].max_row == 11
    return verdict(checks)


def advance(case, replies, output):
    if case not in CASES or not isinstance(replies, list) or len(replies) > 4 or not all(
            isinstance(x, str) and len(x) <= 100000 for x in replies):
        raise ValueError('Invalid response array')
    out = live.destination(output)
    try:
        if case.startswith('T'):
            return retail(case, replies, out)
        if case in ('G1', 'G8'):
            return live.office(case, replies, out)
        return workbook(case, replies, out)
    except (ValueError, KeyError, IndexError, TypeError, AttributeError, ArithmeticError):
        if not replies:
            raise
        return verdict({'schema': False})


if __name__ == '__main__':
    body = sys.stdin.buffer.read(2000001)
    if len(body) > 2000000:
        raise ValueError('Input too long')
    print(json.dumps(advance(sys.argv[1], json.loads(body.decode('utf-8-sig')), sys.argv[2]), ensure_ascii=True))
