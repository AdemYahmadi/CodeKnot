from .models import Product


class Cart:
    def __init__(self):
        self.items: list[Product] = []

    def add(self, product: Product):
        self.items.append(product)

    def total(self):
        return sum(item.price for item in self.items)
