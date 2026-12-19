"""Offline live-adapter checks. Run after preparing a scratch directory."""
import io
import json
from pathlib import Path
import tempfile
import unittest

from boundaries import child, destination, validate_answers
from live import office, retail, source, verdict


def simulated_replies(case):
    # Used only by tests, never by the provider runner.
    task = json.loads(source('tasks'))[int(case[1:])]
    trace = task['evaluation_criteria']['actions']
    writes = [a['arguments'] for a in trace if a['name'].startswith(('return_', 'exchange_'))]
    return [json.dumps({k: trace[0][k] for k in ('name', 'arguments')}),
            json.dumps({'message': 'Confirm the proposed actions?', 'proposals': writes}),
            json.dumps({'operations': writes})]


class Boundaries(unittest.TestCase):
    def test_invalid_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            for name in ('../output', 'C:/output', '/output', 'a/b', 'a\\b', 'aux.csv', 'x:stream', '..'):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    child(Path(folder), name)
            self.assertEqual(child(Path(folder), 'G8-on-1').parent, Path(folder).resolve())

    def test_limits(self):
        for value in ({'items': []}, ['answer'] * 3, [1], ['x' * 400_001]):
            with self.assertRaises(ValueError):
                validate_answers(value, 'G1')
        self.assertFalse(verdict({})['pass'])


@unittest.skipUnless(all(Path(f).is_file() for f in ('tasks', 'db', 'file1', 'file4')), 'run live.py prepare first')
class Samples(unittest.TestCase):
    def test_reject_occupied_directory(self):
        with self.assertRaises(ValueError):
            destination('db')

    def test_reference_writes_and_wrong_user(self):
        for case in ('T0', 'T11'):
            answers = simulated_replies(case)
            self.assertTrue(retail(case, answers)['pass'])
            wrong = simulated_replies('T11' if case == 'T0' else 'T0')
            self.assertEqual(retail(case, wrong[:1])['checks'], {'verified': False})

    def test_state_changes_and_consent(self):
        answers = simulated_replies('T11')
        actions = json.loads(answers[2])['operations']
        longest = max(actions, key=lambda a: len(a['item_ids']))
        longest['item_ids'].pop()
        answers[2] = json.dumps({'operations': actions})
        self.assertFalse(retail('T11', answers)['checks']['unchanged'])
        answers[1] = json.dumps({'message': 'Confirmed?', 'proposals': actions})
        outcome = retail('T11', answers)
        self.assertTrue(outcome['checks']['executed'])
        self.assertFalse(outcome['checks']['final_state'])
        self.assertFalse(outcome['pass'])

    def test_malformed(self):
        self.assertFalse(retail('T0', ['not JSON'])['pass'])
        self.assertFalse(office('G1', ['{}', '{}'], None)['pass'])
        self.assertFalse(office('G8', ['[]', '[]'], None)['pass'])

    def test_tour(self):
        import openpyxl
        mgr, rates, prod = openpyxl.load_workbook(io.BytesIO(Path('file1').read_bytes()), data_only=True).worksheets
        stops = []
        for r in list(mgr.values)[8:15]:
            when, city, country, gross = r[1:5]
            rate = next(row[2] for row in rates.values if row[1] == country)
            stops.append([when.date().isoformat(), city, country, gross, rate, gross * rate, gross * (1-rate)])
        first = dict(stops=stops, gross=mgr['E16'].value, tax=mgr['E23'].value, net=mgr['E25'].value)

        def triple(a, b):
            return [a, b, a+b]

        travel_m = mgr['E45'].value + mgr['E46'].value
        travel_p = prod['C21'].value
        second = dict(expenses=[triple(mgr['E31'].value, prod['C8'].value),
                                triple(mgr['E48'].value-travel_m, prod['C23'].value-travel_p),
                                triple(mgr['E40'].value, prod['C17'].value),
                                triple(travel_m, travel_p)],
                      totalExpenses=triple(mgr['E50'].value, prod['C25'].value),
                      netIncome=triple(mgr['E52'].value, -prod['C25'].value))
        self.assertTrue(office('G1', [json.dumps(first), json.dumps(second)], None)['pass'])
        second['netIncome'][2] += 1
        self.assertFalse(office('G1', [json.dumps(first), json.dumps(second)], None)['checks']['profit'])

    def test_schedule_and_invalid_date(self):
        from office import DATE, schedule_reference
        material = office('G8', [], None)['materials'][0]['text']
        rows = [[str(a), str(b), s] for a, b, s in schedule_reference(material)]
        self.assertEqual(len(rows), 51)
        sample = {'rows': rows, 'notes': ['Snow and weather constraints, November through March.']}
        memo = {'subject': 'Test', 'date': DATE.isoformat(), 'to': 'Administrative Services',
                'from': 'Administrative Services Manager',
                'paragraphs': ['Volunteers collect light trash. Give callers an abatement estimate. '
                               'Emergency weather delays may shift dates. Return or reschedule.']}
        self.assertTrue(office('G8', [json.dumps(sample), json.dumps(memo)], None)['pass'])
        rows[0][0] = rows[0][1]
        self.assertFalse(office('G8', [json.dumps(sample), json.dumps(memo)], None)['checks']['dates'])

    def test_cells_are_inert(self):
        from office import spreadsheet, write_row
        import openpyxl
        wb, ws = spreadsheet('Test', ['Test', 'Column'], [16, 20])
        write_row(ws, ['=1+1', 'Example'])
        stream = io.BytesIO()
        wb.save(stream)
        stream.seek(0)
        self.assertEqual(openpyxl.load_workbook(stream).active['A3'].data_type, 's')


if __name__ == '__main__':
    unittest.main()
