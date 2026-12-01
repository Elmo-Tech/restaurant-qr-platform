import { FoodImageMatcher, type MatchableFoodImage } from './food-image-matcher';

const matcher = new FoodImageMatcher([
  { code: 'BURGER', group: 'DISH', aliases: ['burger', 'برجر', 'hamburger'] },
  { code: 'CHICKEN', group: 'PROTEIN', aliases: ['chicken', 'فراخ', 'pollo'] },
  { code: 'BEEF', group: 'PROTEIN', aliases: ['beef', 'لحم بقري', 'manzo'] },
  { code: 'PIZZA', group: 'DISH', aliases: ['pizza', 'بيتزا'] },
  { code: 'MARGHERITA', group: 'DISH', aliases: ['margherita pizza', 'بيتزا مارجريتا'] },
  { code: 'RAW', group: 'PREPARATION', aliases: ['raw', 'نيء'] },
  { code: 'READY_TO_SERVE', group: 'PREPARATION', aliases: ['ready to serve'] },
  { code: 'STRAWBERRY', group: 'INGREDIENT', aliases: ['strawberry', 'فراولة', 'fragola'] },
  { code: 'BANANA', group: 'INGREDIENT', aliases: ['banana', 'موز'] },
  { code: 'STRAWBERRY_JUICE', group: 'DRINK', aliases: ['strawberry juice', 'عصير فراولة', 'succo di fragola'] },
  { code: 'STRAWBERRY_MILKSHAKE', group: 'DRINK', aliases: ['strawberry milkshake', 'ميلك شيك فراولة'] },
  { code: 'MILK', group: 'INGREDIENT', aliases: ['milk', 'latte'] },
  { code: 'LATTE', group: 'DRINK', aliases: ['latte', 'لاتيه'] },
]);

function image(id: string, names: string[], tagCodes: string[], categoryNames = ['Burger', 'برجر']): MatchableFoodImage {
  return { id, names, tagCodes, categoryNames, subcategoryNames: [], revision: 1, assetPath: '/media/' + id + '.jpg' };
}
const chicken = image('chicken', ['Chicken Burger', 'برجر فراخ'], ['CHICKEN', 'BURGER', 'READY_TO_SERVE']);
const beef = image('beef', ['Beef Burger'], ['BEEF', 'BURGER', 'READY_TO_SERVE']);
const pizza = image('pizza', ['Margherita Pizza'], ['MARGHERITA', 'READY_TO_SERVE'], ['Pizza', 'بيتزا']);

describe('FoodImageMatcher', () => {
  it('matches full multilingual product identity, not a broad category', () => {
    expect(matcher.match({ kind: 'PRODUCT', names: ['برجر فراخ', 'Chicken burger'] }, [beef, chicken])).toEqual([chicken]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['pollo hamburger'] }, [beef, chicken])).toEqual([chicken]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Burger'] }, [beef, chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Special mix'], categoryNames: ['Burger'] }, [beef, chicken])).toEqual([]);
  });

  it('refuses unknown qualifiers and conflicting ingredients or translations', () => {
    expect(matcher.match({ kind: 'PRODUCT', names: ['Seafood pizza'] }, [pizza])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger', 'Beef burger'] }, [beef, chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'], descriptions: ['Beef'] }, [chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'], categoryNames: ['Pizza'] }, [chicken])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'] }, [{ ...chicken, tagCodes: ['BEEF', 'BURGER'] }])).toEqual([]);
  });

  it('does not confuse raw presentation or ambiguous aliases', () => {
    expect(matcher.match({ kind: 'PRODUCT', names: ['Chicken burger'] }, [{ ...chicken, tagCodes: ['CHICKEN', 'BURGER', 'RAW'] }])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['latte'] }, [image('latte', ['Latte'], ['LATTE'])])).toEqual([]);
  });

  it('uses a verified specific ingredient subtype only with matching category context', () => {
    const juice = { ...image('juice', ['Strawberry juice', 'عصير فراولة'], ['STRAWBERRY', 'STRAWBERRY_JUICE', 'READY_TO_SERVE'], ['Juices', 'عصائر']), subcategoryNames: ['Strawberry juice', 'عصير فراولة'] };
    const shake = { ...image('shake', ['Strawberry milkshake'], ['STRAWBERRY', 'STRAWBERRY_MILKSHAKE', 'READY_TO_SERVE'], ['Milkshakes']), subcategoryNames: ['Strawberry milkshake'] };
    expect(matcher.match({ kind: 'PRODUCT', names: ['فراولة'], categoryNames: ['العصائر'] }, [shake, juice])).toEqual([juice]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Strawberry'] }, [juice, shake])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Strawberry'], categoryNames: ['Juices'] }, [{ ...juice, tagCodes: [...juice.tagCodes, 'BANANA'] }])).toEqual([]);
    expect(matcher.match({ kind: 'PRODUCT', names: ['Strawberry'], categoryNames: ['Juices'], descriptions: ['banana'] }, [juice])).toEqual([]);
    expect(matcher.match({ kind: 'CATEGORY', names: ['العصائر'] }, [juice, shake])).toEqual([juice]);
  });

  it('allows a verified subtype parent tag but rejects contradictory tags even in an exact title', () => {
    const specific = { ...pizza, tagCodes: [...pizza.tagCodes, 'PIZZA'], subcategoryNames: ['Margherita Pizza'] };
    expect(matcher.match({ kind: 'PRODUCT', names: ['Margherita pizza'] }, [specific])).toEqual([specific]);
    const conflicting = { ...chicken, names: ['Special chicken burger'], tagCodes: [...chicken.tagCodes, 'BEEF'] };
    expect(matcher.match({ kind: 'PRODUCT', names: ['Special chicken burger'] }, [conflicting])).toEqual([]);
  });

  it('selects representative category images by reviewed taxonomy and caps results', () => {
    const photos = [chicken, beef, pizza, { ...chicken, id: 'a' }, { ...chicken, id: 'b' }];
    expect(matcher.match({ kind: 'CATEGORY', names: ['برجر'] }, photos).map((row) => row.id)).toEqual(['a', 'b', 'beef']);
    expect(matcher.match({ kind: 'CATEGORY', names: ['Unknown category'] }, photos)).toEqual([]);
  });
});
