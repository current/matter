// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import arch from "../../../../../../../matter/product-art/arch.webp";
import bags from "../../../../../../../matter/product-art/bags.webp";
import balcony from "../../../../../../../matter/product-art/balcony.webp";
import dusk from "../../../../../../../matter/product-art/dusk.webp";

const hotels = [arch, dusk, balcony];

export function productIllustration(isHotel: boolean | undefined, index: number) {
  return isHotel ? hotels[index % hotels.length]! : bags;
}
