"""Prepare a paired six-source study from the mixed-URL MultiHop-RAG questions."""
from pathlib import Path
import json
from news import dataset, development, sha


def prepare(folder):
    articles = {a["url"]: a for a in dataset(folder, "corpus.json")}
    questions = dataset(folder, "MultiHopRAG.json")

    def eligible(case):
        urls = {e["url"] for e in case["evidence_list"]}
        return len(urls) == len(case["evidence_list"]) == 2 and {development(u) for u in urls} == {True, False}

    candidates = sorted((i for i, q in enumerate(questions) if eligible(q)), key=lambda i: sha(questions[i]["query"]))
    used = set()
    groups = {}
    ids = []
    for group in range(12):
        selected = []
        refs = set()
        for j in range(3):
            n = 3 * group + j
            kind = ["comparison_query", "temporal_query"][n % 2]
            target = ["yes", "no", "no", "yes"][n % 4]
            for i in candidates:
                case = questions[i]
                if case["question_type"] != kind or case["answer"].strip().lower() != target:
                    continue
                urls = {e["url"] for e in case["evidence_list"]}
                if not used.intersection(urls):
                    used.update(urls)
                    refs.update(urls)
                    ids.append(i)
                    selected.append(i)
                    break
            else:
                raise ValueError("No eligible question")
        sources = sorted(refs, key=sha)
        documents = []
        for url in sources:
            article = articles[url]
            header = article["title"] + "\n" + article["source"] + " · " + article["published_at"][:10]
            documents.append(header + "\n\n" + article["body"].strip())
        turns = []
        for i in selected:
            case = questions[i]
            slots = sorted(sources.index(e["url"])+1 for e in case["evidence_list"])
            turns.append(dict(row=i, query=case["query"], answer=case["answer"].strip().lower(), slots=slots))
        groups["N" + str(group+1)] = dict(documents=documents, turns=turns)
    assert len(used) == 72
    body = json.dumps(groups, ensure_ascii=False, separators=(",", ":"))
    print("Rows", ids)
    print("SHA-256", sha(body))
    (folder / "briefs-input.json").write_bytes(body.encode())


if __name__ == "__main__":
    assert not Path.cwd().is_relative_to(Path(__file__).resolve().parents[2])
    prepare(Path.cwd())
