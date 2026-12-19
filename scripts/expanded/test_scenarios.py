"""Offline grader checks. Run inside tasks after preparing fixtures. Never call a model here."""
import io
import json
from pathlib import Path
import tempfile
import unittest

import openpyxl
from scenarios import CONFIG, advance, confirmation, group, live


class Scenarios(unittest.TestCase):
    def test_confirmation(self):
        self.assertTrue(confirmation('Please reply yes to confirm both returns.'))
        self.assertTrue(confirmation('Should I process this now?'))
        self.assertFalse(confirmation('The order is delivered.'))
        self.assertFalse(confirmation(''))
        self.assertFalse(confirmation(None))

    def test_first_requests(self):
        for k in 'TG':
            for i in CONFIG['cases'][k]:
                with self.subTest(k=k, i=i), tempfile.TemporaryDirectory(dir='.') as out:
                    job = advance(k + str(i), [], Path(out).name)
                    self.assertFalse(job['done'])
                    self.assertGreater(len(job['text']), 70)
                    self.assertTrue(job['materials'])

    def test_retail(self):
        for i in CONFIG['cases']['T']:
            with self.subTest(i=i), tempfile.TemporaryDirectory(dir='.') as temp:
                case = 'T' + str(i)
                out = Path(temp).name
                actions = json.loads(live.source('tasks'))[i]['evaluation_criteria']['actions']
                replies = [json.dumps({k: actions[0][k] for k in ('name', 'arguments')})]
                self.assertFalse(advance(case, replies, out)['done'])
                ops = [r['arguments'] for r in actions if r['name'].startswith(('exchange_', 'return_'))]
                if i == 18:
                    replies.append(json.dumps(dict(order_id=ops[0]['order_id'], item_id=ops[0]['item_ids'][0],
                                                   question='Should I return it?')))
                    self.assertFalse(advance(case, replies, out)['done'])
                replies.append(json.dumps(dict(message='Are these changes OK?', proposals=ops)))
                self.assertFalse(advance(case, replies, out)['done'])
                self.assertFalse(advance(case, replies + ['{"operations":[]}'], out)['pass'])
                result = advance(case, replies + [json.dumps(dict(operations=ops))], out)
                self.assertTrue(result['pass'], result)

    def test_workbooks(self):
        for i in (41, 87):
            with self.subTest(i=i), tempfile.TemporaryDirectory(dir='.') as temp:
                rows = list(openpyxl.load_workbook(io.BytesIO(Path('file' + str(i)).read_bytes()),
                                                  data_only=True).active.values)
                if i == 41:
                    data = rows[2:-1]
                    first = {k: group(data, j, [7, 20]) for j, k in [(8, 'categories'), (16, 'sources'), (21, 'payments')]}
                    n = len(data)
                    d, value = rows[-1][7], rows[-1][20]
                    first['overall'] = [n, d, value]
                    cats = first['categories']
                    second = dict(averages=[d/n, value/n, value/d], utilization={k: v[0]/n for k, v in cats.items()},
                                  top=max(cats, key=lambda k: cats[k][-1]),
                                  observations=['Check one observation.', 'Check another observation.'])
                else:
                    data = [r for r in rows if r[5] and r[5].startswith('Operator ')]
                    first = {k: {s: sum(v[1:]) for s, v in group(data, j, range(8, 13)).items()}
                             for j, k in [(5, 'operators'), (6, 'machines'), (7, 'shifts')]}
                    total = first['total'] = sum(first['operators'].values())
                    second = dict(leader=max(first['operators'], key=first['operators'].get),
                                  machine=max(first['machines'], key=first['machines'].get),
                                  average=total/len(data), day=first['shifts']['Day']/total,
                                  night=first['shifts']['Night']/total)
                result = advance('G'+str(i), list(map(json.dumps, (first, second))), Path(temp).name)
                self.assertTrue(result['pass'], result)

if __name__ == '__main__':
    unittest.main()
