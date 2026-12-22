"""Sample project for trying out CodeKnot."""

from shop.cart import Cart
from shop.models import Product
from utils import format_price

cart = Cart()
cart.add(Product("Book", 12.5))
cart.add(Product("Pen", 1.2))
print(format_price(cart.total()))
