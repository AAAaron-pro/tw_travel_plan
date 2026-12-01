team = input()
results = input()

ab_score = 0
cd_score = 0

# Positions [left, right] from each team's perspective facing the net
# ab (top, facing down): a=right, b=left
# cd (bottom, facing up): c=left, d=right
ab_pos = ['b', 'a']  # [left, right]
cd_pos = ['c', 'd']  # [left, right]

serving_team = team

# Initial server: score 0 (even) → right side player
if serving_team == 'ab':
    server = ab_pos[1]  # 'a'
else:
    server = cd_pos[1]  # 'd'

for r in results:
    if r == '0':  # ab scores
        ab_score += 1
        if serving_team == 'ab':
            # Same team scored → same server, swap positions
            ab_pos[0], ab_pos[1] = ab_pos[1], ab_pos[0]
        else:
            # Serve transfers to ab
            serving_team = 'ab'
            if ab_score % 2 == 0:
                server = ab_pos[1]  # right
            else:
                server = ab_pos[0]  # left
    else:  # cd scores
        cd_score += 1
        if serving_team == 'cd':
            # Same team scored → same server, swap positions
            cd_pos[0], cd_pos[1] = cd_pos[1], cd_pos[0]
        else:
            # Serve transfers to cd
            serving_team = 'cd'
            if cd_score % 2 == 0:
                server = cd_pos[1]  # right
            else:
                server = cd_pos[0]  # left

print(server)
