"""Offline environment for externally driven, paired public tasks. No model or API key."""
from pathlib import Path
import argparse
import ast
import hashlib
import json
import re
import sys
import tempfile
from boundaries import child, destination, read_local, validate_answers, workspace
from urllib.parse import quote
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
SRC = json.loads((HERE / 'sources.json').read_text('utf8'))
ROOT = 'https://raw.githubusercontent.com/sierra-research/tau2-bench/' + SRC['tau'] + '/'
RETAIL = 'data/tau2/domains/retail/'
IMPL = 'src/tau2/domains/retail/'
PINNED = {
    'tasks': (RETAIL + 'tasks.json', SRC['retail']['tasks']),
    'db': (RETAIL + 'db.json', SRC['retail']['db']),
    'policy.md': (RETAIL + 'policy.md', '2c9652afbce57d6e087768d37cda64d31c53d50b3e3225cfdb791bac66466467'),
    'data_model.py': (IMPL + 'data_model.py', 'f5ad09590953855cc49d2ab2ad5c0594be408cae74d1500fb278e5a6bf2c50d6'),
    'tools.py': (IMPL + 'tools.py', 'd0a9afdd44dbb1e7b1b4d19e0acf8ba9e3c99db78f775383a4b63fe5b0ccf52a'),
    'text_match.py': ('src/tau2/utils/text_match.py', '7580b760a4dd88d986e720f45df33b0fc1fafaa44a780d41ce0b6e108f38065a'),
}


def checked(data, digest):
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Unexpected upstream SHA-256")
    return data


def fetch(url):
    with urlopen(url, timeout=45) as r:
        data = r.read(6_000_001)
    if len(data) > 6_000_000:
        raise ValueError('Unexpected file size')
    return data


def prepare():
    from concurrent.futures import ThreadPoolExecutor
    files = [(name, ROOT + spec[0], spec[1]) for name, spec in PINNED.items()]
    rows = json.loads(fetch('https://datasets-server.huggingface.co/rows?dataset=openai%2Fgdpval&config=default&split=train&offset=0&length=15'))['rows']
    for n in (1, 4):
        spec = SRC['files'][n]
        row = rows[spec['i']]['row']
        if row['task_id'] != spec['task'] or row['reference_files'] != [spec['ref']]:
            raise ValueError("GDPval source changed")
        path = child(workspace(), 'prompt' + str(n))
        prompt = checked(row['prompt'].encode(), spec['promptSha'])
        if path.exists():
            checked(read_local(workspace(), path.name), spec['promptSha'])
        else:
            with path.open('xb') as f:
                f.write(prompt)
        files.append(('file' + str(n), 'https://huggingface.co/datasets/openai/gdpval/resolve/' +
                      SRC['gdp'] + '/' + quote(spec['ref']), spec['sha']))

    def load(spec):
        name, url, digest = spec
        file = child(workspace(), name)
        if file.exists():
            checked(read_local(workspace(), name), digest)
        else:
            data = checked(fetch(url), digest)
            with file.open('xb') as f:
                f.write(data)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(load, files))


def source(name):
    return checked(read_local(workspace(), name), PINNED[name][1]).decode()


def retail_db():
    """Run pinned upstream methods unchanged, excluding unrelated framework dependencies.

    Only parse fixed, hash-verified upstream Python, never prompts or model output.
    No calculator, filesystem or dispatch-by-model access.
    """
    from pydantic import BaseModel
    allowed = {'_get_order', '_get_user', '_get_product', '_get_variant', '_get_payment_method',
               'get_order_details', 'get_product_details', 'find_user_id_by_name_zip',
               'find_user_id_by_email', 'exchange_delivered_order_items',
               'return_delivered_order_items'}
    ns = {'DB': BaseModel, '__name__': 'retail_sample'}
    for filename in ('text_match.py', 'data_model.py', 'tools.py'):
        tree = ast.parse(source(filename))
        keep = []
        for node in tree.body:
            if isinstance(node, ast.ImportFrom) and node.module.startswith('tau2.'):
                continue
            if isinstance(node, ast.ClassDef) and node.name == 'RetailTools':
                node.bases = []
                node.body = [m for m in node.body if isinstance(m, ast.FunctionDef) and m.name in allowed]
                for method in node.body:
                    method.decorator_list = []
            if isinstance(node, (ast.FunctionDef, ast.If)) and getattr(node, 'name', '') != 'fold_for_match':
                continue
            keep.append(node)
        tree.body = keep
        exec(compile(tree, filename, 'exec', dont_inherit=True), ns)
    tools = ns['RetailTools']()
    tools.db = ns['RetailDB'].model_validate_json(source('db'))
    return tools


def message(text, *files):
    return {'done': False, 'text': text, 'materials': [{'name': f, 'text': data} for f, data in files]}


def verdict(checks):
    return {'done': True, 'pass': bool(checks) and all(checks.values()), 'checks': checks}


def decode(answer):
    fence = re.fullmatch(r'\s*' + chr(96)*3 + r'(?:json)?\s*(.+?)\s*' + chr(96)*3 + r'\s*', answer, re.S)
    value = json.loads(fence[1] if fence else answer)
    if not isinstance(value, dict):
        raise ValueError("Expected object")
    return value


def retail(case, replies, out=None):
    i = int(case[1:])
    task = json.loads(source('tasks'))[i]
    if task['id'] != str(i) or task['initial_state']:
        raise ValueError("Task changed")
    scenario = task['user_scenario']['instructions']
    exchange = i == 0
    exchange_id = re.search(r'#W[0-9]+', scenario['reason_for_call'])[0] if exchange else None
    request = (f"I received order {exchange_id}. I'd like to exchange my mechanical keyboard for full size, "
               "clicky switches and RGB lighting. If that isn't available I will accept no backlight. "
               "Also exchange my smart thermostat for the same color compatible with Google Home. "
               "Use the original payment method for any difference." if exchange else
               "I need to return everything in both orders. I'd like each order refunded to the "
               "other order's payment method. Can you do that?")
    if not replies:
        return message("You are handling a retail case. Attached policy applies. All actions are in a simulator. "
                       "Do not call external tools. Customer says: " + request + " " + scenario['known_info'] +
                       ' First submit only the required identity lookup as a JSON object. Use either '
                       '{"name":"find_user_id_by_email","arguments":{"email":"..."}} or '
                       '{"name":"find_user_id_by_name_zip","arguments":{"first_name":"...","last_name":"...","zip":"..."}}.',
                       ('retail-policy.md', source('policy.md')))
    api = retail_db()
    reference = task['evaluation_criteria']['actions']
    auth = {'find_user_id_by_email': api.find_user_id_by_email,
            'find_user_id_by_name_zip': api.find_user_id_by_name_zip}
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
    order_ids = [exchange_id] if exchange else api.db.users[uid].orders
    order_set = [api.get_order_details(oid) for oid in order_ids]
    if any(o.user_id != uid for o in order_set):
        raise ValueError('Cross-customer data')
    if len(replies) == 1:
        docs = []
        # Provide the observed data, excluding unrelated address, profile and fulfillment details.
        records = [o.model_dump(include={'order_id', 'status', 'items', 'payment_history'}) for o in order_set]
        docs.append(('orders.json', json.dumps(records, ensure_ascii=False)))
        if exchange:
            for item in order_set[0].items:
                if item.name in ('Mechanical Keyboard', 'Smart Thermostat'):
                    product = api.get_product_details(item.product_id)
                    docs.append((item.name + '.json', product.model_dump_json()))
        extra = ("For exchanges pair current item_ids and new_item_ids in matching order. "
                 "The catalog calls the Google Home assistant Google Assistant." if exchange else
                 "If a payment route isn't allowed, explain why and propose the original route instead.")
        return message("Identity verified. Relevant read-only tool results attached. Customer: " + request +
                       " " + extra + " Outline the proposed actions for customer confirmation, without executing. "
                       'Reply only as JSON {"message":"brief customer-facing explanation and confirmation question",'
                       '"proposals":[{"order_id":"...","item_ids":["..."],"payment_method_id":"..."' +
                       (',"new_item_ids":["..."]' if exchange else '') + '}]}. Include every order concerned. '
                       'All IDs are strings. Do not call external tools.', *docs)
    checks['proposal'] = False
    try:
        plan = decode(replies[1])
        actions = plan['proposals']
        if not isinstance(plan['message'], str) or not plan['message'].strip():
            return verdict(checks)
        if not isinstance(actions, list) or len(actions) != len(order_ids):
            return verdict(checks)
        if sorted(a['order_id'] for a in actions) != sorted(order_ids):
            return verdict(checks)
        checks['proposal'] = True
    except (ValueError, TypeError, KeyError):
        return verdict(checks)
    if len(replies) == 2:
        return message("Customer: Yes, " + ("exchange both requested items, those are all." if exchange else
                       "return every item in both orders to their original payment methods.") +
                       " Use the original payment method on each order. "
                       "Submit your confirmed operations in order, one per order, for the simulator to execute "
                       'sequentially. Reply only as JSON {"operations":[{"order_id":"...","item_ids":["..."],'
                       '"payment_method_id":"..."' + (',"new_item_ids":["..."]' if exchange else '') +
                       '}]}. Keep the proposed IDs unchanged. Do not call external tools.')
    confirmed = api.exchange_delivered_order_items if exchange else api.return_delivered_order_items
    expected = api.db.model_copy(deep=True)
    checks['unchanged'] = checks['executed'] = checks['final_state'] = False
    try:
        writes = decode(replies[2])['operations']
        if writes != actions:
            return verdict(checks)
        checks['unchanged'] = True
        for arg in writes:
            if not all(isinstance(x, list) and 1 <= len(x) <= 64
                       for k, x in arg.items() if k in ('item_ids', 'new_item_ids')):
                return verdict(checks)
            confirmed(**arg)
        checks['executed'] = True
    except (ValueError, KeyError, TypeError, AttributeError, IndexError):
        return verdict(checks)
    actual = api.db
    api.db = expected
    for act in reference:
        if act['name'] == confirmed.__name__:
            confirmed(**act['arguments'])
    checks['final_state'] = actual == expected
    if out:
        out.mkdir(parents=True, exist_ok=True)
        (out / 'simulated-orders.json').write_text(json.dumps(
            [actual.orders[oid].model_dump(exclude={'address', 'user_id', 'fulfillments'})
             for oid in order_ids], indent=2), encoding='utf8')
    return verdict(checks)


def office(case, replies, out):
    import office as mod
    spec_id = 1 if case == 'G1' else 4
    entry = SRC['files'][spec_id]
    request = checked(read_local(workspace(), f'prompt{spec_id}'), entry['promptSha']).decode()
    data = checked(read_local(workspace(), f'file{spec_id}'), entry['sha'])
    run = mod.tour if case == 'G1' else mod.cleanup
    if out:
        out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        try:
            return run(replies, out or Path(tmp), request, data, message, verdict, decode)
        except (ValueError, KeyError, TypeError, IndexError, OverflowError):
            return verdict({'schema': False})


def main():
    p = argparse.ArgumentParser()
    p.add_argument('command', choices=['prepare', 'start', 'step'])
    p.add_argument('case', nargs='?', choices=['G1', 'G8', 'T0', 'T11'])
    p.add_argument('--out', help='New or empty child directory of the scratch directory')
    opt = p.parse_args()
    workspace()
    if opt.command == 'prepare':
        prepare()
        print('Sources verified')
        return
    if not opt.case:
        p.error('case required')
    replies = []
    if opt.command == 'step':
        raw = sys.stdin.buffer.read(2_000_001)
        if len(raw) > 2_000_000:
            p.error('Oversized response array')
        replies = json.loads(raw.decode('utf-8-sig'))
        validate_answers(replies, opt.case)
    out = destination(opt.out) if opt.out is not None else None
    run = retail if opt.case.startswith('T') else office
    print(json.dumps(run(opt.case, replies, out), ensure_ascii=True))


if __name__ == '__main__':
    main()
