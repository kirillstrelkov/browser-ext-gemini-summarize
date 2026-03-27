.PHONY: all clean build fmt

all: clean install_dep fmt build 

fmt:
	npm run fmt

clean:
	rm -rf node_modules
	rm -rf dist

install_dep:
	npm install

build: clean
	npm run release
