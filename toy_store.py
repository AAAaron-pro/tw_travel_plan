from collections import OrderedDict
import re

counts = OrderedDict()

while True:
    line = input()
    if line == "end":
        break
    if line in counts:
        counts[line] += 1
    else:
        counts[line] = 1

# Record first appearance order
order = {name: i for i, name in enumerate(counts)}

# Check if name contains English letters
def has_english(name):
    return bool(re.search(r'[a-zA-Z]', name))

local = []
imported = []

for name, cnt in counts.items():
    item = (name, cnt)
    if has_english(name):
        imported.append(item)
    else:
        local.append(item)

# Sort key: quantity desc, name length asc, first appearance asc
def sort_key(item):
    name, cnt = item
    return (-cnt, len(name), order[name])

local.sort(key=sort_key)
imported.sort(key=sort_key)

result = [[name, cnt] for name, cnt in local + imported]
print(result)
