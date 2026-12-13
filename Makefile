.PHONY: all clean clean-all install_dep fmt lint test build tag fix_styles

all: clean install_dep fmt lint test build

fmt:
	npm run fmt

lint:
	npm run lint

test:
	npm test

clean:
	npm run clean

clean-all:
	npm run clean:all

install_dep:
	npm install

build:
	npm run release

tag:
	@export VERSION=$$(jq -r ".version" package.json); \
	git tag v$$VERSION || true
	git push --tags

fix_styles:
	./fix_styles.sh
