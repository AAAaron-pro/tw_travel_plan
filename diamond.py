n = int(input())

# 上半部（包含中間最寬的一行）
for i in range(1, n + 1):
    spaces = ' ' * (n - i)
    stars = '*' * (2 * i - 1)
    print(spaces + stars)

# 下半部
for i in range(1, n):
    spaces = ' ' * i
    stars = '*' * (2 * (n - i) - 1)
    print(spaces + stars)
