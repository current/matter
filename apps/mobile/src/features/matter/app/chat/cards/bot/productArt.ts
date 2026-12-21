// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import type { ImageRequireSource } from "react-native";
const arch: ImageRequireSource = require("../../../../../../../../../matter/product-art/arch.webp");
const bags: ImageRequireSource = require("../../../../../../../../../matter/product-art/bags.webp");
const balcony: ImageRequireSource = require("../../../../../../../../../matter/product-art/balcony.webp");
const dusk: ImageRequireSource = require("../../../../../../../../../matter/product-art/dusk.webp");

const hotels = [arch, dusk, balcony];

export function productIllustration(isHotel: boolean | undefined, index: number) {
  return isHotel ? hotels[index % hotels.length]! : bags;
}
