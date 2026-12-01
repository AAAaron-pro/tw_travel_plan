# 讀取寬 x 與高 y
x, y = map(int, input().split(','))

# 讀取 y 列牆面
rows = [input().strip() for _ in range(y)]

# 檢查 V0 到 V8 哪些等級在每一列都存在
valid_routes = []
for grade in range(9):  # 0 到 8
    target = str(grade)
    # 如果每一列都有該等級的岩點
    if all(target in row for row in rows):
        valid_routes.append(f"V{grade}")

# 輸出結果
if valid_routes:
    # 數量;各等級以/相隔
    print(f"{len(valid_routes)};{'/'.join(valid_routes)}")
else:
    print("No valid route")
