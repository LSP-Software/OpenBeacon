import { describePeopleHere, peopleAtPlace } from "@openbeacon/client-core/places.ts";
import { placeKey, useFrame } from "../frame.tsx";
import { Avatar } from "./Avatar.tsx";
import { Panel } from "./Panel.tsx";

export const PlacesPanel = () => {
  const { data, selectedPlaceKey, showPlace } = useFrame();
  const rows = new Map(data.rows.map((row) => [row.userId, row]));
  const located = data.pins.flatMap((pin) =>
    pin.timestamp === null ? [] : [{ ...pin, timestamp: pin.timestamp }],
  );

  return (
    <Panel title="Places" side="left">
      <div className="min-h-0 flex-1 overflow-auto pb-4">
        {data.groups.length === 0 ? (
          <p className="px-4 py-6 text-center text-tertiary-text">
            You’re not in any groups yet. Join or create one in the app.
          </p>
        ) : null}
        {data.shownGroups.map((group) => {
          const index = data.groups.findIndex((item) => item.id === group.id);
          const places = data.places[index];
          const pins = data.placePins.filter((place) => place.groupId === group.id);
          return (
            <section key={group.id} aria-label={group.name}>
              <h2 className="flex items-center gap-2 border-t border-border px-4 pt-3 pb-2 text-[13px] font-semibold text-secondary-text">
                <i
                  aria-hidden="true"
                  className="size-2 flex-none rounded-full"
                  style={{ backgroundColor: data.getGroupColor(group.id) }}
                />
                {group.name}
              </h2>
              {data.placesFailed[index] ? (
                <div className="border-t border-border px-4 py-3">
                  <p className="font-display text-base font-semibold">Couldn’t load places</p>
                  <p className="text-tertiary-text">Check your connection and try again.</p>
                  <button
                    type="button"
                    disabled={data.placesFetching}
                    onClick={data.retryPlaces}
                    className="mt-3 h-9 rounded-lg border border-tertiary-text px-3.5 font-semibold disabled:opacity-60"
                  >
                    Try again
                  </button>
                </div>
              ) : places === undefined ? (
                <p className="flex justify-center border-t border-border py-4">
                  <span
                    role="status"
                    aria-label="Loading"
                    className="size-5 animate-spin rounded-full border-2 border-tertiary-text border-t-transparent"
                  />
                </p>
              ) : places.length === 0 ? (
                <p className="border-t border-border px-4 py-3 text-tertiary-text">No places yet</p>
              ) : (
                <ul>
                  {places.map((place) => {
                    const pin = pins.find((item) => item.id === place.id);
                    if (!place.geometry || !pin) {
                      return (
                        <li
                          key={place.id}
                          className="flex items-center gap-3 border-t border-border px-4 py-3"
                        >
                          <span aria-hidden="true" className="w-7 flex-none text-center text-2xl">
                            {place.emoji}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-display text-base font-semibold">
                              {place.name}
                            </span>
                            <span className="block text-tertiary-text">
                              Syncing, this can take a few minutes
                            </span>
                          </span>
                        </li>
                      );
                    }
                    const here = peopleAtPlace({
                      geometry: place.geometry,
                      now: data.now,
                      people: located.filter((person) => pin.memberUserIds.includes(person.userId)),
                    }).flatMap((person) => {
                      const row = rows.get(person.userId);
                      return row ? [row] : [];
                    });
                    const selected = selectedPlaceKey === placeKey(pin);
                    return (
                      <li key={place.id} className="border-t border-border">
                        <button
                          type="button"
                          aria-pressed={selected}
                          aria-label={`${place.name}, ${describePeopleHere(here.map((row) => row.memberName))}. Show on map`}
                          onClick={() => showPlace(pin)}
                          className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-tint ${
                            selected ? "bg-tint" : ""
                          }`}
                        >
                          <span aria-hidden="true" className="w-7 flex-none text-center text-2xl">
                            {place.emoji}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-display text-base font-semibold">
                              {place.name}
                            </span>
                            <span className="block text-secondary-text">
                              {here.length > 0 ? "Here now" : "Nobody here now"}
                            </span>
                          </span>
                          {here.length > 0 ? (
                            <span aria-hidden="true" className="flex flex-none">
                              {here.map((row, rowIndex) => (
                                <span key={row.userId} className={rowIndex > 0 ? "-ml-4" : ""}>
                                  <Avatar
                                    color={row.color}
                                    image={row.image}
                                    name={row.memberName}
                                    ring={0}
                                    ringColors={[]}
                                    size={28}
                                  />
                                </span>
                              ))}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </Panel>
  );
};
