budget = int(input())
desk_names = input().split()
desk_prices = list(map(int, input().split()))
chair_names = input().split()
chair_prices = list(map(int, input().split()))
shelf_names = input().split()
shelf_prices = list(map(int, input().split()))

for i in range(len(desk_names)):
    for j in range(len(chair_names)):
        for k in range(len(shelf_names)):
            total = desk_prices[i] + chair_prices[j] + shelf_prices[k]
            if total <= budget:
                print(f"{desk_names[i]}/{chair_names[j]}/{shelf_names[k]}:{total}")
