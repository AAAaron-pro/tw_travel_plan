import re
from typing import List, Optional

class ParkingLot:
    def __init__(self):
        # 記錄場內車輛: car_id -> {"entry_time": str, "position": Optional[str]}
        self.cars = {}
        # 記錄車位佔用情況: position_id -> car_id
        self.positions = {}

    def _is_valid_car_id(self, car_id: str) -> bool:
        # 車牌兩種格式: ###-@@@@ 及 @@@@-## (#為A-Z, @為0-9)
        pattern = r'^([A-Z]{3}-[0-9]{4}|[0-9]{4}-[A-Z]{2})$'
        return bool(re.match(pattern, car_id))

    def entry(self, car_id: str, entry_time: str) -> bool:
        if not self._is_valid_car_id(car_id):
            print(f"Invalid car_id {car_id}")
            return False
        if car_id in self.cars:
            print(f"Already exist {car_id}")
            return False
        self.cars[car_id] = {"entry_time": entry_time, "position": None}
        print(f"Entry {car_id}")
        return True

    def get_all_cars(self) -> List[str]:
        # 排序規則: 進場時間由早而晚，相同則按車牌字典序由小至大
        sorted_cars = sorted(self.cars.keys(), key=lambda c: (self.cars[c]["entry_time"], c))
        return sorted_cars

    def print_all_cars(self) -> None:
        # DO NOT modify it.
        print(" ".join(self.get_all_cars()))

    def park(self, car_id: str, position_id: str) -> bool:
        if not self._is_valid_car_id(car_id):
            print(f"Invalid car_id {car_id}")
            return False
        if car_id not in self.cars:
            print(f"{car_id} not exist")
            return False
        if position_id in self.positions and self.positions[position_id] != car_id:
            print(f"{position_id} is full")
            return False
        
        # 若該車原本有停在其他車位，釋放原車位
        old_pos = self.cars[car_id]["position"]
        if old_pos and old_pos in self.positions:
            del self.positions[old_pos]
        
        self.positions[position_id] = car_id
        self.cars[car_id]["position"] = position_id
        print(f"{car_id} was parked at {position_id}")
        return True

    def search_position(self, car_id: str) -> str:
        if not self._is_valid_car_id(car_id):
            msg = f"Invalid car_id {car_id}"
            print(msg)
            return msg
        if car_id not in self.cars:
            msg = f"{car_id} not exist"
            print(msg)
            return msg
        pos = self.cars[car_id]["position"]
        if pos is None:
            msg = f"{car_id} not parked yet"
            print(msg)
            return msg
        msg = f"{car_id} was parked at {pos}"
        print(msg)
        return msg

    def search_entry_time(self, car_id: str) -> str:
        if not self._is_valid_car_id(car_id):
            msg = f"Invalid car_id {car_id}"
            print(msg)
            return msg
        if car_id not in self.cars:
            msg = f"{car_id} not exist"
            print(msg)
            return msg
        time = self.cars[car_id]["entry_time"]
        msg = f"{car_id} entered the parking lot at {time}"
        print(msg)
        return msg

    def exit(self, car_id: str) -> bool:
        if not self._is_valid_car_id(car_id):
            print(f"Invalid car_id {car_id}")
            return False
        if car_id not in self.cars:
            print(f"{car_id} not exist")
            return False
        pos = self.cars[car_id]["position"]
        if pos and pos in self.positions:
            del self.positions[pos]
        del self.cars[car_id]
        print(f"{car_id} exit")
        return True
