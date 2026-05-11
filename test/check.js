import process from 'node:process';
import path from 'node:path';
import test from 'ava';
import esmock from 'esmock';

const packageFixture = {
	name: 'update-notifier-tester',
	version: '1.2.3',
};

const withDateNow = async (value, callback) => {
	const dateNow = Date.now;
	const {NODE_ENV} = process.env;
	Date.now = () => value;
	process.env.NODE_ENV = 'ava-test';

	try {
		await callback();
	} finally {
		Date.now = dateNow;
		if (NODE_ENV === undefined) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = NODE_ENV;
		}
	}
};

const createUpdateNotifier = async (t, {spawn = () => ({unref() {}})} = {}) => {
	class ConfigStore {
		constructor(name, defaults) {
			t.is(name, `update-notifier-${packageFixture.name}`);

			this.path = `/tmp/${name}.json`;
			this.store = new Map(Object.entries(defaults));
		}

		get(key) {
			return this.store.get(key);
		}

		set(key, value) {
			this.store.set(key, value);
		}

		delete(key) {
			this.store.delete(key);
		}
	}

	const {default: UpdateNotifier} = await esmock('../update-notifier.js', {
		configstore: ConfigStore,
		'node:child_process': {spawn},
		'is-in-ci': false,
	});

	return {UpdateNotifier};
};

test('check uses and clears cached update information', async t => {
	await withDateNow(1000, async () => {
		const {UpdateNotifier} = await createUpdateNotifier(t);
		const notifier = new UpdateNotifier({
			pkg: packageFixture,
			updateCheckInterval: Number.POSITIVE_INFINITY,
		});

		notifier.config.set('update', {
			current: '1.0.0',
			latest: '2.0.0',
			name: packageFixture.name,
			type: 'major',
		});

		notifier.check();

		t.deepEqual(notifier.update, {
			current: packageFixture.version,
			latest: '2.0.0',
			name: packageFixture.name,
			type: 'major',
		});
		t.is(notifier.config.get('update'), undefined);
	});
});

test('check spawns detached background process when interval elapsed', async t => {
	await withDateNow(10_000, async () => {
		let spawnArguments;
		let unrefCalled = false;

		const {UpdateNotifier} = await createUpdateNotifier(t, {
			spawn(...arguments_) {
				spawnArguments = arguments_;

				return {
					unref() {
						unrefCalled = true;
					},
				};
			},
		});

		const notifier = new UpdateNotifier({
			pkg: packageFixture,
			updateCheckInterval: 1000,
		});

		notifier.config.set('lastUpdateCheck', 0);
		notifier.check();

		t.truthy(spawnArguments);
		t.is(spawnArguments[0], process.execPath);
		t.is(path.basename(spawnArguments[1][0]), 'check.js');
		t.deepEqual(JSON.parse(spawnArguments[1][1]), {
			pkg: packageFixture,
			distTag: 'latest',
			updateCheckInterval: 1000,
		});
		t.deepEqual(spawnArguments[2], {
			detached: true,
			stdio: 'ignore',
		});
		t.true(unrefCalled);
	});
});
