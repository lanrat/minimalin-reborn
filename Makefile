
# Extract version (X.Y) from git tag, stripping 'v' prefix. Pebble requires patch version to be 0.
GIT_VERSION=$(shell v=$$(git describe --tags --abbrev=0 2>/dev/null | sed 's/^v//' | cut -d. -f1,2); echo "$${v:-0.0}").0
NAME=$(shell cat package.json | grep '"name":' | head -1 | sed 's/,//g' |sed 's/"//g' | awk '{ print $2 }')

default: build

init_overlays:
	mkdir -p resources/data
	touch resources/data/OVL_aplite.bin
	touch resources/data/OVL_basalt.bin
	touch resources/data/OVL_chalk.bin
	touch resources/data/OVL_diorite.bin
	touch resources/data/OVL_flint.bin
	touch resources/data/OVL_gabbro.bin

build: set-version build-config-release init_overlays
	pebble build

debug: set-version build-config-debug init_overlays
	pebble build

# A build with weather diagnostics: the watch and phone keep a log of every
# weather update, and Settings opens a report of it (see README). For our own
# testing only: never release it.
diag: set-version build-config-diag init_overlays
	DIAGNOSTICS=1 pebble build

set-version:
	@sed 's/"version": "[^"]*"/"version": "$(GIT_VERSION)"/' package.template.json > package.json
	@echo "Version: $(GIT_VERSION)"

# build_config.js also carries the version, which the JS passes to the settings
# page: the watch's C code can't read its own version, but the JS ships in the
# same PBW, so the two always match.
build-config-release:
	@printf 'window.DEBUG = false;\nwindow.APP_VERSION = "%s";\n' "$(GIT_VERSION)" > src/pkjs/build_config.js

build-config-debug:
	@printf 'window.DEBUG = true;\nwindow.APP_VERSION = "%s";\n' "$(GIT_VERSION)" > src/pkjs/build_config.js

build-config-diag:
	@printf 'window.DEBUG = true;\nwindow.DIAGNOSTICS = true;\nwindow.APP_VERSION = "%s";\n' "$(GIT_VERSION)" > src/pkjs/build_config.js

config:
	pebble emu-app-config --emulator $(PEBBLE_EMULATOR)

log:
	pebble logs --emulator $(PEBBLE_EMULATOR)

install:
	pebble install --emulator $(PEBBLE_EMULATOR)

clean:
	pebble clean
	rm -f src/pkjs/build_config.js

size:
	pebble analyze-size

logs:
	pebble logs --emulator $(PEBBLE_EMULATOR)

phone-logs:
	pebble logs --phone ${PEBBLE_PHONE}

screenshot:
	pebble screenshot --phone ${PEBBLE_PHONE}

deploy:
	pebble install --phone ${PEBBLE_PHONE}

timeline-on:
	pebble emu-set-timeline-quick-view on

timeline-off:
	pebble emu-set-timeline-quick-view off

wipe:
	pebble wipe

# Host-side unit tests: the C config store and dimming colors (need cmocka:
# libcmocka-dev) and the phone-side weather JS (needs node).
test:
	mkdir -p build/test
	$(CC) -std=c99 -Wall -Wextra -Wno-unused-parameter -Wno-unused-variable -Wno-missing-braces -Wno-deprecated-declarations -I test -I src/c \
		-Wl,--wrap=persist_read_data,--wrap=persist_write_data,--wrap=GColorFromHEX \
		test/config_test.c src/c/config.c -lcmocka -o build/test/config_test
	./build/test/config_test
	$(CC) -std=c99 -Wall -Wextra -Wno-unused-parameter -Wno-deprecated-declarations -I src/c \
		test/dim_color_test.c src/c/dim_color.c -lcmocka -o build/test/dim_color_test
	./build/test/dim_color_test
	$(CC) -std=c99 -Wall -Wextra -Wno-unused-parameter -Wno-deprecated-declarations -DDIAGNOSTICS -I src/c \
		test/diag_ring_test.c src/c/diag_ring.c -lcmocka -o build/test/diag_ring_test
	./build/test/diag_ring_test
	node test/app_test.js src/pkjs/app.js

.PHONY: all build debug diag build-config-diag test config log install clean size logs screenshot deploy timeline-on timeline-off wipe phone-logs build-config-release build-config-debug set-version
