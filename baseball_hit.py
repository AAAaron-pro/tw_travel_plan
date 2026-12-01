hand = input()
position = input()

left_side = {"SS", "3B", "LF"}
right_side = {"RF", "2B", "1B"}

if hand == "R":
    if position in left_side:
        print("拉打")
    else:
        print("推打")
else:  # hand == "L"
    if position in right_side:
        print("拉打")
    else:
        print("推打")
