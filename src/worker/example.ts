/** The program that a new bench starts with. */
export const EXAMPLE = `// Blink an LED.
//
// Wire it like this, then press Run:
//   GP15 -> 330 ohm resistor -> long leg of the LED
//   short leg of the LED -> GND
//
// The small green LED on the Pico blinks along, so you can
// see that the program runs before you wire anything.
#include <stdio.h>
#include "pico/stdlib.h"

#define LED_PIN 15
#define ONBOARD_LED 25

int main(void) {
    stdio_init_all();
    gpio_init(LED_PIN);
    gpio_set_dir(LED_PIN, GPIO_OUT);
    gpio_init(ONBOARD_LED);
    gpio_set_dir(ONBOARD_LED, GPIO_OUT);

    while (true) {
        gpio_put(LED_PIN, 1);
        gpio_put(ONBOARD_LED, 1);
        printf("on\\n");
        sleep_ms(500);

        gpio_put(LED_PIN, 0);
        gpio_put(ONBOARD_LED, 0);
        printf("off\\n");
        sleep_ms(500);
    }
}
`;
