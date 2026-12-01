import sys

def main():
    lines = sys.stdin.read().splitlines()
    if not lines:
        return

    # 第一行包含一個整數，為判斷相不相似的閾值
    threshold = float(lines[0].strip())

    customers = []
    for line in lines[1:]:
        line = line.strip()
        if not line or line == 'end':
            break
        parts = line.split()
        name = parts[0]
        raw_items = parts[1:]
        # 保留商品出現順序並去重
        items = list(dict.fromkeys(raw_items))
        item_set = set(items)
        customers.append((name, items, item_set))

    # 對每一個顧客計算推薦商品
    for name_a, items_a, set_a in customers:
        len_a = len(set_a)
        recommended = []
        rec_set = set()

        for name_b, items_b, set_b in customers:
            if name_a == name_b:
                continue

            # 計算交集數量
            intersection_count = len(set_a.intersection(set_b))
            
            # 相似度 = 交集大小 / 自己購買商品數量
            # 判斷相似度是否達到閾值
            if len_a > 0 and (intersection_count / len_a) * 100 >= threshold - 1e-9:
                for item in items_b:
                    if item not in set_a and item not in rec_set:
                        recommended.append(item)
                        rec_set.add(item)

        # 輸出結果
        if recommended:
            print(f"{name_a} {' '.join(recommended)}")
        else:
            print(name_a)

if __name__ == '__main__':
    main()
