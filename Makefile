.PHONY: all clean build fmt tag

all: clean install_dep fmt build 

fmt:
	npm run fmt

clean:
	rm -rf node_modules
	rm -rf dist

install_dep:
	npm install

build:
	rm -rf dist
	npm run release

tag:
	@export VERSION=$$(jq -r ".version" package.json); \
	git tag v$$VERSION || true
	git push --tags

fix_styles:
	./fix_styles.sh
