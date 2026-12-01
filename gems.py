import sys

# 讀取所有輸入並依換行切成串列（自動去除結尾換行符號）
lines = sys.stdin.read().splitlines()

# 用 '-' 串接並輸出
print("-".join(lines))
