/* SPDX-License-Identifier: GPL-2.0-or-later */
#pragma once
#include <stdint.h>
#include <stdbool.h>
#define SIDE 320
#define BYTES (SIDE * SIDE * 4)
struct pose_input {
    uint8_t rgba[BYTES];
    float aspect;
};
struct pose_result {
    uint8_t rgba[BYTES];
    unsigned people;
};
struct pose_task;
struct pose_task *pose_create(void);
void pose_release(struct pose_task *);
bool pose_send(struct pose_task *, struct pose_input *, uint64_t);
int pose_read(struct pose_task *, struct pose_result *, uint64_t *);
void pose_shutdown(void);
