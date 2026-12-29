// Default FreeRTOS hooks. They are weak, so a learner's program can define its own.
#include "FreeRTOS.h"
#include "task.h"
#include "hardware/sync.h"
#include "pico/platform.h"

__attribute__((weak)) void vApplicationStackOverflowHook(TaskHandle_t task, char *name) {
    (void)task;
    panic("stack overflow in task %s", name);
}

__attribute__((weak)) void vApplicationMallocFailedHook(void) {
    panic("FreeRTOS heap exhausted");
}

// Sleep until the next interrupt instead of spinning, as low-power firmware does.
__attribute__((weak)) void vApplicationIdleHook(void) {
    __wfi();
}
