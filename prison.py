import re

line = input().strip().rstrip('.')
cats = 0
people = 0

parts = line.split(',')
for part in parts:
    part = part.strip()
    if 'cat' in part:
        cats = int(re.search(r'\d+', part).group())
    elif 'people' in part or 'person' in part:
        people = int(re.search(r'\d+', part).group())

heads = cats + people
legs = cats * 4 + people * 2

head_str = "head" if heads == 1 else "heads"
leg_str = "leg" if legs == 1 else "legs"

print(f"{heads} {head_str}, {legs} {leg_str}.")
