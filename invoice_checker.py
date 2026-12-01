# 統一發票對獎機器
# 讀取輸入
line1 = input().split(',')
special = line1[0]                              # 特別獎
grand = line1[1]                                # 特獎
first_prizes = [line1[2], line1[3], line1[4]]   # 頭獎 x3
additional = line1[5]                           # 增開六獎

invoices = input().split(',')

winners = []
total = 0

for inv in invoices:
    prize = 0

    # 特別獎：8 位全符合 → 1000 萬
    if inv == special:
        prize = 10000000
    # 特獎：8 位全符合 → 200 萬
    elif inv == grand:
        prize = 2000000
    else:
        best = 0
        # 對頭獎（含衍生的二～六獎）
        for fp in first_prizes:
            if inv == fp:
                best = max(best, 200000)    # 頭獎 20 萬
            elif inv[-7:] == fp[-7:]:
                best = max(best, 40000)     # 二獎 4 萬
            elif inv[-6:] == fp[-6:]:
                best = max(best, 10000)     # 三獎 1 萬
            elif inv[-5:] == fp[-5:]:
                best = max(best, 4000)      # 四獎 4 千
            elif inv[-4:] == fp[-4:]:
                best = max(best, 1000)      # 五獎 1 千
            elif inv[-3:] == fp[-3:]:
                best = max(best, 200)       # 六獎 200

        # 增開六獎：末 3 碼符合 → 200
        if inv[-3:] == additional:
            best = max(best, 200)

        prize = best

    if prize > 0:
        winners.append(inv)
        total += prize

# 排序（字串排序即為題目要求的逐位比較）
winners.sort()

if winners:
    print(winners)
else:
    print('No match numbers')
print(total)
